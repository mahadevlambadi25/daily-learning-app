import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/api";
import { estimateReadTime } from "@/lib/lesson-content";
import { capabilitiesFor, type Capabilities } from "@/lib/auth/permissions";
import {
  ACTIONS_REQUIRING_COMMENT,
  ACTIONS_REQUIRING_COMPLETE,
  canEditContent,
  canPerform,
  nextStatus,
  publishIssues,
  STATUS_LABELS,
} from "@/lib/lesson-workflow";
import { LESSON_STATUSES, REVIEW_COMMENT_MAX, type LessonAction, type LessonInput, type LessonStatus } from "@/lib/validation";

export const ADMIN_PAGE_SIZE = 20;

/**
 * Case-insensitive title search on both databases: SQLite's LIKE already ignores case, while
 * PostgreSQL needs `mode: "insensitive"` (which the SQLite client rejects, hence the check).
 */
function titleSearch(q: string): Prisma.StringFilter {
  const isPostgres = /^postgres(ql)?:/i.test(process.env.DATABASE_URL ?? "");
  return (isPostgres ? { contains: q, mode: "insensitive" } : { contains: q }) as Prisma.StringFilter;
}

/**
 * Loads the acting user's roles fresh from the database (not from a cached session), so a role
 * that was just revoked takes effect immediately. Every service function below calls this: the
 * API routes only authenticate, and permissions are enforced here.
 */
export async function loadActor(actorId: string): Promise<{ id: string; caps: Capabilities }> {
  const roles = await prisma.role.findMany({ where: { userId: actorId }, select: { role: true } });
  const caps = capabilitiesFor(roles.map((r) => r.role));
  if (!caps.isStaff) throw new ApiError(403, "forbidden", "Editorial access required.");
  return { id: actorId, caps };
}

/** Display names ("Name" or the email) for user ids, for author/reviewer fields. */
export async function userLabels(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((i): i is string => !!i))];
  if (!unique.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, email: true, profile: { select: { displayName: true } } } });
  return new Map(users.map((u) => [u.id, u.profile?.displayName?.trim() || u.email]));
}

export type AdminLessonFilters = {
  q?: string;
  topicId?: string;
  status?: string;
  scheduledDate?: string; // YYYY-MM-DD (UTC day)
  page?: number;
};

export async function listLessons(f: AdminLessonFilters) {
  const where: Prisma.LessonWhereInput = {};
  if (f.q?.trim()) where.title = titleSearch(f.q.trim());
  if (f.topicId) where.topicId = f.topicId;
  if (f.status && (LESSON_STATUSES as readonly string[]).includes(f.status)) where.status = f.status;
  if (f.scheduledDate && /^\d{4}-\d{2}-\d{2}$/.test(f.scheduledDate)) {
    const start = new Date(`${f.scheduledDate}T00:00:00.000Z`);
    where.scheduledAt = { gte: start, lt: new Date(start.getTime() + 86_400_000) };
  }
  const page = Math.max(1, f.page ?? 1);
  const [items, total] = await Promise.all([
    prisma.lesson.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * ADMIN_PAGE_SIZE,
      take: ADMIN_PAGE_SIZE,
      select: {
        id: true,
        title: true,
        status: true,
        rightsBasis: true,
        requiresSources: true,
        readTimeMinutes: true,
        publishedAt: true,
        scheduledAt: true,
        updatedAt: true,
        topic: { select: { id: true, name: true } },
        _count: { select: { sources: true } },
      },
    }),
    prisma.lesson.count({ where }),
  ]);
  return {
    items: items.map((l) => ({
      ...l,
      warnings: [
        ...(!l.rightsBasis ? ["Rights basis missing"] : []),
        ...(l.requiresSources && l._count.sources === 0 ? ["Sources missing"] : []),
      ],
    })),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE)),
  };
}

export function getLessonForEdit(id: string) {
  return prisma.lesson.findUnique({
    where: { id },
    include: {
      sources: { orderBy: { createdAt: "asc" } },
      questions: { orderBy: { displayOrder: "asc" } },
      topic: { select: { id: true, name: true } },
    },
  });
}

function toLessonData(input: LessonInput) {
  const [t1, t2, t3] = input.takeaways;
  const readTimeOverride = input.readTimeMinutes != null;
  return {
    topicId: input.topicId,
    title: input.title,
    hook: input.hook,
    body: input.body,
    takeaway1: t1,
    takeaway2: t2,
    takeaway3: t3,
    actionText: input.actionText,
    readTimeOverride,
    readTimeMinutes: readTimeOverride
      ? input.readTimeMinutes!
      : estimateReadTime(input.hook, input.body, t1, t2, t3, input.actionText),
    tags: input.tags,
    editorNotes: input.editorNotes,
    rightsBasis: input.rightsBasis ?? null,
    requiresSources: input.requiresSources,
    isRepeatable: input.isRepeatable,
  };
}

function childRows(input: LessonInput) {
  return {
    sources: input.sources.map((s) => ({
      sourceTitle: s.sourceTitle,
      sourceUrl: s.sourceUrl || null,
      authorOrPublisher: s.authorOrPublisher || null,
      accessedAt: s.accessedAt ? new Date(s.accessedAt) : null,
      rightsBasis: s.rightsBasis ?? null,
      reviewerNote: s.reviewerNote || null,
    })),
    questions: input.questions.map((q, i) => ({ ...q, displayOrder: i })),
  };
}

async function assertActiveTopic(topicId: string) {
  const topic = await prisma.topic.findFirst({ where: { id: topicId, isActive: true } });
  if (!topic) throw new ApiError(400, "validation_error", "Choose an active topic.", { topicId: "Choose an active topic." });
}

function issuesFor(input: LessonInput) {
  const d = toLessonData(input);
  return publishIssues({ ...d, sourcesCount: input.sources.length });
}

export async function createLesson(input: LessonInput, actorId: string) {
  const actor = await loadActor(actorId);
  if (!actor.caps.canAuthor) throw new ApiError(403, "forbidden", "Only authors can create lessons.");
  await assertActiveTopic(input.topicId);
  const { sources, questions } = childRows(input);
  const lesson = await prisma.lesson.create({
    data: {
      ...toLessonData(input),
      status: "draft",
      createdBy: actorId,
      updatedBy: actorId,
      sources: { create: sources },
      questions: { create: questions },
    },
  });
  await audit(actorId, "create", lesson.id, { title: lesson.title });
  return lesson;
}

export async function updateLesson(id: string, input: LessonInput, actorId: string) {
  const existing = await prisma.lesson.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, "not_found", "Lesson not found.");
  const actor = await loadActor(actorId);
  if (!actor.caps.canAuthor && !actor.caps.canPublish) throw new ApiError(403, "forbidden", "You don't have permission to edit lessons.");
  if (existing.status === "archived") throw new ApiError(409, "invalid_state", "Restore this lesson to draft before editing.");
  if (existing.status === "in_review" || existing.status === "approved" || existing.status === "scheduled") {
    throw new ApiError(409, "invalid_state", "This lesson is locked while it is awaiting review or publishing. Return it to draft to edit it.");
  }
  if (!canEditContent(actor.caps, existing.status)) throw new ApiError(403, "forbidden", "You don't have permission to edit this lesson.");
  await assertActiveTopic(input.topicId);

  // Lessons past draft must stay complete after edits (published lessons stay publishable).
  if (existing.status === "published") {
    const { errors } = issuesFor(input);
    if (errors.length) throw new ApiError(400, "incomplete_lesson", errors[0], { _: errors.join(" ") });
  }

  const { sources, questions } = childRows(input);
  const lesson = await prisma.$transaction(async (tx) => {
    await tx.lessonSource.deleteMany({ where: { lessonId: id } });
    await tx.lessonQuestion.deleteMany({ where: { lessonId: id } });
    return tx.lesson.update({
      where: { id },
      data: {
        ...toLessonData(input),
        updatedBy: actorId,
        sources: { create: sources },
        questions: { create: questions },
      },
    });
  });
  await audit(actorId, "update", id, { status: lesson.status });
  return lesson;
}

/**
 * Applies an editorial status action. Enforces, in order: the lesson exists, the transition is
 * valid for its current status, the actor's role (and the four-eyes rule) allow it, content
 * validation, and a status-conditional write so concurrent edits can't skip a step.
 */
export async function applyLessonAction(id: string, action: LessonAction, actorId: string, scheduledAtIso?: string, comment?: string, opts: { confirmOverride?: boolean } = {}) {
  const actor = await loadActor(actorId);
  const lesson = await prisma.lesson.findUnique({ where: { id }, include: { _count: { select: { sources: true } } } });
  if (!lesson) throw new ApiError(404, "not_found", "Lesson not found.");

  const to = nextStatus(lesson.status, action);
  if (!to) throw new ApiError(409, "invalid_transition", `Cannot ${action.replace(/_/g, " ")} a lesson that is ${STATUS_LABELS[lesson.status as LessonStatus]?.toLowerCase() ?? lesson.status}.`);

  const permission = canPerform(action, lesson.status, actor.caps, lesson, actorId);
  if (!permission.ok) throw new ApiError(403, "forbidden", permission.reason ?? "You don't have permission to do that.");

  if (ACTIONS_REQUIRING_COMPLETE.has(action)) {
    const { errors, fields } = publishIssues({ ...lesson, sourcesCount: lesson._count.sources });
    if (errors.length) throw new ApiError(400, "incomplete_lesson", errors[0], { ...fields, _: errors.join(" ") });
  }

  // The override bypasses four-eyes, so a direct API call must carry an explicit confirmation too.
  if (action === "admin_override_approve" && opts.confirmOverride !== true) {
    throw new ApiError(400, "confirmation_required", "Admin Override Approval must be explicitly confirmed.", { confirmOverride: "Confirm the Admin Override first." });
  }

  const note = comment?.trim() || undefined;
  if (note && note.length > REVIEW_COMMENT_MAX) throw new ApiError(400, "validation_error", "Comment is too long.", { comment: "Comment is too long." });
  if (ACTIONS_REQUIRING_COMMENT.has(action) && !note) {
    throw new ApiError(400, "validation_error", "Explain what needs to change so the author can fix it.", { comment: "Feedback is required when requesting changes." });
  }

  // Publishing (now or scheduled) is only ever possible for a lesson a reviewer has approved.
  if ((action === "publish" || action === "schedule") && (!lesson.approvedAt || !lesson.approvedBy)) {
    throw new ApiError(409, "not_approved", "This lesson has no recorded approval, so it can't be published.");
  }

  const now = new Date();
  const data: Prisma.LessonUpdateInput = { status: to, updatedBy: actorId };

  if (action === "schedule" || action === "reschedule") {
    const at = scheduledAtIso ? new Date(scheduledAtIso) : null;
    if (!at || Number.isNaN(at.getTime()) || at <= now) {
      throw new ApiError(400, "validation_error", "Choose a future publish time.", { scheduledAt: "Must be in the future." });
    }
    data.scheduledAt = at;
    data.publishedBy = actorId;
  }
  if (action === "submit") {
    data.submittedAt = now;
    data.submittedBy = actorId;
    data.approvedAt = null;
    data.approvedBy = null;
  }
  if (action === "approve" || action === "admin_override_approve") {
    data.approvedAt = now;
    data.approvedBy = actorId;
    data.reviewedAt = now;
    data.reviewedBy = actorId;
    data.reviewFeedback = note ?? null;
  }
  if (action === "request_changes") {
    data.reviewedAt = now;
    data.reviewedBy = actorId;
    data.reviewFeedback = note ?? null;
    data.approvedAt = null;
    data.approvedBy = null;
  }
  if (action === "publish") {
    data.publishedAt = now;
    data.publishedBy = actorId;
    data.scheduledAt = null;
  }
  if (action === "cancel_schedule") {
    data.scheduledAt = null;
    data.publishedBy = null;
  }
  if (action === "unpublish" || action === "restore" || action === "return_to_draft") {
    data.approvedAt = null;
    data.approvedBy = null;
    data.scheduledAt = null;
  }

  // The status change and its audit record commit together or not at all, so an approval can never
  // exist without its audit entry. The write is conditional on the status we validated against, so a
  // concurrent approval can't be applied twice (the loser gets 409 and writes nothing).
  const isApproval = action === "approve" || action === "admin_override_approve";
  await prisma.$transaction(async (tx) => {
    const res = await tx.lesson.updateMany({ where: { id, status: lesson.status }, data: data as Prisma.LessonUpdateManyMutationInput });
    if (!res.count) throw new ApiError(409, "conflict", "This lesson was changed by someone else. Reload and try again.");
    await tx.auditLog.create({
      data: {
        actorId,
        // Override approvals get their own action name so they can never be confused with reviewer approvals.
        action: action === "admin_override_approve" ? ADMIN_OVERRIDE_AUDIT_ACTION : action,
        entityType: "lesson",
        entityId: id,
        details: JSON.stringify({
          from: lesson.status,
          to,
          scheduledAt: scheduledAtIso ?? null,
          ...(note ? { comment: note } : {}),
          ...(isApproval ? { approvedByAdminOverride: action === "admin_override_approve" } : {}),
        }),
      },
    });
  });
  return prisma.lesson.findUniqueOrThrow({ where: { id } });
}

/** Adds an internal review comment (never shown to learners) without changing the status. */
export async function addReviewComment(id: string, actorId: string, comment: string) {
  const actor = await loadActor(actorId);
  if (!actor.caps.canReview && !actor.caps.canAuthor) throw new ApiError(403, "forbidden", "Only authors and reviewers can comment.");
  const lesson = await prisma.lesson.findUnique({ where: { id }, select: { id: true, status: true } });
  if (!lesson) throw new ApiError(404, "not_found", "Lesson not found.");
  const text = comment.trim();
  if (!text) throw new ApiError(400, "validation_error", "Write a comment.", { comment: "Write a comment." });
  if (text.length > REVIEW_COMMENT_MAX) throw new ApiError(400, "validation_error", "Comment is too long.", { comment: "Comment is too long." });
  await audit(actorId, "comment", id, { status: lesson.status, comment: text });
}

/** True when at least one other account (admin or reviewer) could review lessons this user wrote. */
export async function hasOtherReviewer(userId: string): Promise<boolean> {
  return (await prisma.role.count({ where: { role: { in: ["admin", "reviewer"] }, userId: { not: userId } } })) > 0;
}

/** Audit action name for approvals made with Admin Override (reviewer approvals stay "approve"). */
export const ADMIN_OVERRIDE_AUDIT_ACTION = "ADMIN_OVERRIDE_APPROVAL";

/**
 * Which lessons' CURRENT approval was made with Admin Override: the latest approval entry in the
 * audit log decides, so a later normal approval after a resubmit correctly clears the marker.
 */
export async function approvedByOverride(lessonIds: string[]): Promise<Set<string>> {
  if (!lessonIds.length) return new Set();
  const rows = await prisma.auditLog.findMany({
    where: { entityType: "lesson", entityId: { in: lessonIds }, action: { in: ["approve", ADMIN_OVERRIDE_AUDIT_ACTION] } },
    orderBy: { createdAt: "desc" },
    select: { entityId: true, action: true },
  });
  const seen = new Set<string>();
  const result = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.entityId)) continue;
    seen.add(r.entityId);
    if (r.action === ADMIN_OVERRIDE_AUDIT_ACTION) result.add(r.entityId);
  }
  return result;
}

export type QueueTab = "pending" | "changes" | "approved" | "published";
const QUEUE_STATUS: Record<QueueTab, string> = { pending: "in_review", changes: "changes_requested", approved: "approved", published: "published" };

/** Approval queue: lessons waiting on a reviewer (default), the author, or a publisher; plus recently published. */
export async function listApprovalQueue(tab: QueueTab = "pending") {
  const status = QUEUE_STATUS[tab] ?? "in_review";
  const [rows, grouped] = await Promise.all([
    prisma.lesson.findMany({
      where: { status },
      // Oldest submission first, so nothing waits forever. Published: newest first.
      orderBy: tab === "published" ? [{ publishedAt: "desc" }, { id: "asc" }] : [{ submittedAt: "asc" }, { updatedAt: "asc" }],
      take: tab === "published" ? 30 : 100,
      select: {
        id: true,
        title: true,
        status: true,
        createdBy: true,
        submittedBy: true,
        submittedAt: true,
        updatedAt: true,
        reviewedBy: true,
        reviewedAt: true,
        reviewFeedback: true,
        approvedBy: true,
        approvedAt: true,
        publishedAt: true,
        topic: { select: { id: true, name: true, isActive: true } },
      },
    }),
    prisma.lesson.groupBy({ by: ["status"], where: { status: { in: Object.values(QUEUE_STATUS) } }, _count: { _all: true } }),
  ]);
  const [labels, overrides] = await Promise.all([
    userLabels(rows.flatMap((r) => [r.createdBy, r.submittedBy, r.reviewedBy, r.approvedBy])),
    approvedByOverride(rows.filter((r) => r.approvedBy).map((r) => r.id)),
  ]);
  const counts: Record<QueueTab, number> = { pending: 0, changes: 0, approved: 0, published: 0 };
  for (const g of grouped) {
    const tabKey = (Object.keys(QUEUE_STATUS) as QueueTab[]).find((k) => QUEUE_STATUS[k] === g.status);
    if (tabKey) counts[tabKey] = g._count._all;
  }
  return {
    counts,
    items: rows.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      topic: r.topic.name,
      createdBy: r.createdBy,
      submittedBy: r.submittedBy,
      approvedAt: r.approvedAt?.toISOString() ?? null,
      approver: r.approvedBy ? (labels.get(r.approvedBy) ?? null) : null,
      approvedByOverride: overrides.has(r.id),
      publishedAt: r.publishedAt?.toISOString() ?? null,
      // Same rule learners are subject to: published, publish time reached, topic active.
      isLive: r.status === "published" && !!r.publishedAt && r.publishedAt <= new Date() && r.topic.isActive,
      author: labels.get(r.submittedBy ?? r.createdBy ?? "") ?? "Unknown author",
      // Lessons that were put in review before this workflow existed have no submittedAt.
      submittedAt: (r.submittedAt ?? r.updatedAt).toISOString(),
      reviewer: r.reviewedBy ? (labels.get(r.reviewedBy) ?? null) : null,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      feedback: r.reviewFeedback,
    })),
  };
}

/**
 * Permanently deletes a Draft/Archived lesson that no learner has ever received, opened,
 * saved or attempted. Lessons with learner history must be archived instead (PRD §13.1).
 */
export async function deleteLesson(id: string, actorId: string) {
  const actor = await loadActor(actorId);
  if (!actor.caps.canAuthor) throw new ApiError(403, "forbidden", "Only authors can delete lessons.");
  const lesson = await prisma.lesson.findUnique({
    where: { id },
    include: { _count: { select: { deliveries: true, progress: true, bookmarks: true, quizAttempts: true } } },
  });
  if (!lesson) throw new ApiError(404, "not_found", "Lesson not found.");
  if (lesson.status !== "draft" && lesson.status !== "archived") {
    throw new ApiError(409, "invalid_state", "Only drafts and archived lessons can be deleted. Unpublish or archive it first.");
  }
  const c = lesson._count;
  if (c.deliveries + c.progress + c.bookmarks + c.quizAttempts > 0) {
    throw new ApiError(409, "has_history", "Learners have already received this lesson, so it can't be deleted. Keep it archived instead.");
  }
  await prisma.lesson.delete({ where: { id } }); // sources and questions cascade
  await audit(actorId, "delete", id, { title: lesson.title });
}

async function audit(actorId: string | null, action: string, lessonId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { actorId, action, entityType: "lesson", entityId: lessonId, details: JSON.stringify(details) } });
}

export type AuditEntry = { id: string; action: string; createdAt: string; actor: string | null; comment: string | null; from: string | null; to: string | null };

/** Newest first: status changes, review decisions and internal comments with who did what. */
export async function getAuditTrail(lessonId: string): Promise<AuditEntry[]> {
  const rows = await prisma.auditLog.findMany({ where: { entityType: "lesson", entityId: lessonId }, orderBy: { createdAt: "desc" }, take: 50 });
  const labels = await userLabels(rows.map((r) => r.actorId));
  return rows.map((r) => {
    let d: Record<string, unknown> = {};
    try {
      d = JSON.parse(r.details) as Record<string, unknown>;
    } catch {
      /* details are best-effort */
    }
    const str = (v: unknown) => (typeof v === "string" && v ? v : null);
    return { id: r.id, action: r.action, createdAt: r.createdAt.toISOString(), actor: r.actorId ? (labels.get(r.actorId) ?? null) : null, comment: str(d.comment), from: str(d.from), to: str(d.to) };
  });
}

/** Published-lesson count per active topic; low counts mean feeds will run dry (PRD §9). */
export async function getContentCoverage() {
  const [topics, counts] = await Promise.all([
    prisma.topic.findMany({ where: { isActive: true }, orderBy: { displayOrder: "asc" }, select: { id: true, name: true, isFeatured: true } }),
    prisma.lesson.groupBy({ by: ["topicId"], where: { status: "published" }, _count: { _all: true } }),
  ]);
  const byTopic = new Map(counts.map((c) => [c.topicId, c._count._all]));
  return topics.map((t) => ({ ...t, published: byTopic.get(t.id) ?? 0 }));
}
