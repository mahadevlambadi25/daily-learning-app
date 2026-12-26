import "server-only";
import type { SessionUser } from "@/lib/auth/session";
import { canEditContent, canPerform, permittedActions, STATUS_LABELS } from "@/lib/lesson-workflow";
import type { LessonStatus } from "@/lib/validation";
import type { EditorAccess, WorkflowInfo } from "@/components/admin/editor-types";
import { approvedByOverride, userLabels } from "./admin-lessons";

type LessonRow = {
  id: string;
  status: string;
  createdBy: string | null;
  submittedBy: string | null;
  submittedAt: Date | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewFeedback: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  publishedBy: string | null;
  publishedAt: Date | null;
  scheduledAt: Date | null;
};

/** What the signed-in user may do with a lesson, for the UI. The API re-checks every action. */
export function editorAccessFor(user: SessionUser, lesson: LessonRow): EditorAccess {
  const { caps } = user;
  const canEdit = canEditContent(caps, lesson.status);
  const permitted = permittedActions(lesson.status, caps, lesson, user.id);
  let reviewBlockedReason: string | null = null;
  if (lesson.status === "in_review" && caps.canReview && !permitted.includes("approve")) {
    reviewBlockedReason = canPerform("approve", lesson.status, caps, lesson, user.id).reason ?? null;
    if (reviewBlockedReason && caps.isAdmin) reviewBlockedReason += " As an admin you can use Admin Override Approval below.";
  }
  let lockedReason: string | null = null;
  if (!canEdit) {
    const s = STATUS_LABELS[lesson.status as LessonStatus]?.toLowerCase() ?? lesson.status;
    lockedReason = !caps.canAuthor
      ? "You have read-only access to lesson content."
      : lesson.status === "archived"
        ? "Archived lessons are read-only. Restore it to draft to edit."
        : `Content is locked while the lesson is ${s}. Return it to draft to make changes.`;
  }
  return { canAuthor: caps.canAuthor, canReview: caps.canReview, canPublish: caps.canPublish, canEdit, permitted, reviewBlockedReason, canManageUsers: user.isAdmin, lockedReason };
}

/** Author / reviewer / approver / publisher resolved to display names, timestamps as ISO strings. */
export async function workflowInfoFor(lesson: LessonRow): Promise<WorkflowInfo> {
  const [labels, overrides] = await Promise.all([
    userLabels([lesson.createdBy, lesson.submittedBy, lesson.reviewedBy, lesson.approvedBy, lesson.publishedBy]),
    lesson.approvedBy ? approvedByOverride([lesson.id]) : Promise.resolve(new Set<string>()),
  ]);
  const name = (id: string | null) => (id ? (labels.get(id) ?? null) : null);
  return {
    author: name(lesson.createdBy),
    submittedAt: lesson.submittedAt?.toISOString() ?? null,
    submittedBy: name(lesson.submittedBy),
    reviewer: name(lesson.reviewedBy),
    reviewedAt: lesson.reviewedAt?.toISOString() ?? null,
    feedback: lesson.reviewFeedback,
    approvedAt: lesson.approvedAt?.toISOString() ?? null,
    approver: name(lesson.approvedBy),
    approvedByOverride: overrides.has(lesson.id),
    publishedAt: lesson.publishedAt?.toISOString() ?? null,
    publisher: name(lesson.publishedBy),
    scheduledAt: lesson.scheduledAt?.toISOString() ?? null,
  };
}
