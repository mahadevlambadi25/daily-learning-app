import type { LessonAction, LessonStatus } from "./validation";
import { wordCount } from "./lesson-content";
import { isLessonAuthor, type Capabilities } from "./auth/permissions";

/**
 * Stored status values stay lowercase and backwards compatible ("in_review" is what the UI calls
 * PENDING_REVIEW), so existing lessons and learner queries need no data migration.
 */
export const STATUS_LABELS: Record<LessonStatus, string> = {
  draft: "Draft",
  in_review: "Pending review",
  changes_requested: "Changes requested",
  approved: "Approved",
  scheduled: "Scheduled",
  published: "Published",
  archived: "Archived",
};

/**
 * Editorial state machine: which actions are allowed from each status, and where they lead.
 *
 *   draft ──submit──▶ in_review ──approve──▶ approved ──publish──▶ published
 *     ▲                  │  └─request_changes─▶ changes_requested ─submit─▶ in_review
 *     └── return_to_draft ┘                         approved ──schedule──▶ scheduled
 */
const ACTIONS: Record<LessonStatus, Partial<Record<LessonAction, LessonStatus>>> = {
  draft: { submit: "in_review", archive: "archived" },
  changes_requested: { submit: "in_review", return_to_draft: "draft", archive: "archived" },
  in_review: { approve: "approved", admin_override_approve: "approved", request_changes: "changes_requested", return_to_draft: "draft" },
  approved: { publish: "published", schedule: "scheduled", return_to_draft: "draft" },
  scheduled: { reschedule: "scheduled", cancel_schedule: "approved" },
  published: { unpublish: "draft", archive: "archived" },
  archived: { restore: "draft" },
};

export function allowedActions(status: string): LessonAction[] {
  return Object.keys(ACTIONS[status as LessonStatus] ?? {}) as LessonAction[];
}

/** Target status for `action` from `status`, or null if the transition is not allowed. */
export function nextStatus(status: string, action: LessonAction): LessonStatus | null {
  return ACTIONS[status as LessonStatus]?.[action] ?? null;
}

/** Actions that require the lesson to pass the full content checklist. */
export const ACTIONS_REQUIRING_COMPLETE = new Set<LessonAction>(["submit", "approve", "admin_override_approve", "publish", "schedule", "reschedule"]);

/** Actions that must carry a reviewer comment. */
export const ACTIONS_REQUIRING_COMMENT = new Set<LessonAction>(["request_changes"]);

export const ACTION_LABELS: Record<LessonAction, string> = {
  submit: "Submit for approval",
  approve: "Approve",
  admin_override_approve: "Admin Override Approval",
  request_changes: "Request changes",
  publish: "Publish lesson",
  schedule: "Schedule publishing",
  return_to_draft: "Return to draft",
  reschedule: "Reschedule",
  cancel_schedule: "Cancel schedule",
  unpublish: "Unpublish",
  archive: "Archive",
  restore: "Restore to draft",
};

/** Actions the UI must confirm in a dialog first. The server independently requires `confirmOverride` for the override. */
export function needsConfirmation(action: LessonAction): boolean {
  return action === "publish" || action === "admin_override_approve";
}

/** Exact wording shown before an Admin Override Approval is sent. */
export const ADMIN_OVERRIDE_WARNING =
  "You are approving this lesson using Admin Override. This action bypasses the normal four-eyes review rule and will be recorded in the audit log. Do you want to continue?";

/** Statuses in which the content fields may be edited. */
export function isEditableStatus(status: string): boolean {
  return status === "draft" || status === "changes_requested" || status === "published";
}

/** Whether `caps` may edit content in `status` (published lessons are publisher-only). */
export function canEditContent(caps: Capabilities, status: string): boolean {
  if (!caps.canAuthor && !(status === "published" && caps.canPublish)) return false;
  if (status === "published") return caps.canPublish;
  return isEditableStatus(status);
}

type LessonActors = { createdBy: string | null; submittedBy: string | null };

/**
 * Role + status + ownership check for one action. The server calls this to enforce permissions;
 * the UI calls it to show only what the current user may do.
 */
export function canPerform(
  action: LessonAction,
  status: string,
  caps: Capabilities,
  lesson: LessonActors,
  userId: string,
): { ok: boolean; reason?: string } {
  if (!nextStatus(status, action)) return { ok: false, reason: `Not available while the lesson is ${STATUS_LABELS[status as LessonStatus]?.toLowerCase() ?? status}.` };
  switch (action) {
    case "submit":
      return caps.canAuthor ? { ok: true } : { ok: false, reason: "Only authors can submit lessons for approval." };
    case "return_to_draft":
      return caps.canAuthor || caps.canReview || caps.canPublish ? { ok: true } : { ok: false, reason: "You can't change this lesson." };
    case "approve":
    case "request_changes":
      if (!caps.canReview) return { ok: false, reason: "Only reviewers can approve or request changes." };
      if (isLessonAuthor(lesson, userId)) {
        return { ok: false, reason: "You can't review a lesson you created or submitted. Ask another reviewer." };
      }
      return { ok: true };
    case "admin_override_approve":
      // Role-based and deliberately separate from reviewer rights: only the admin role itself.
      // The author may use it on their own lesson; that is the point of the override.
      return caps.isAdmin ? { ok: true } : { ok: false, reason: "Only admins can use Admin Override Approval." };
    case "publish":
    case "schedule":
    case "reschedule":
    case "cancel_schedule":
    case "unpublish":
      return caps.canPublish ? { ok: true } : { ok: false, reason: "Only publishers can publish, schedule or unpublish lessons." };
    case "archive":
      // Archiving something learners can see is a publishing decision.
      if (status === "published") return caps.canPublish ? { ok: true } : { ok: false, reason: "Only publishers can archive a published lesson." };
      return caps.canAuthor || caps.canPublish ? { ok: true } : { ok: false, reason: "You can't archive this lesson." };
    case "restore":
      return caps.canAuthor || caps.canPublish ? { ok: true } : { ok: false, reason: "You can't restore this lesson." };
  }
}

/** Actions the user may perform right now (what the UI offers). */
export function permittedActions(status: string, caps: Capabilities, lesson: LessonActors, userId: string): LessonAction[] {
  return allowedActions(status).filter((a) => canPerform(a, status, caps, lesson, userId).ok);
}

export type PublishCheckLesson = {
  topicId?: string | null;
  title: string;
  hook: string;
  body: string;
  takeaway1: string;
  takeaway2: string;
  takeaway3: string;
  actionText: string;
  rightsBasis: string | null;
  requiresSources: boolean;
  sourcesCount: number;
};

/**
 * Blocking `errors` (submit/approve/publish refused), non-blocking `warnings`, and `fields`:
 * the same errors keyed by form field so the editor can show them next to the input.
 * Required before submission: topic, title, hook, body, exactly 3 takeaways, a practical action,
 * a rights basis, and sources for factual content.
 */
export function publishIssues(l: PublishCheckLesson): { errors: string[]; warnings: string[]; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  if (!l.topicId) fields.topicId = "A primary topic is required.";
  if (!l.title.trim()) fields.title = "Title is required.";
  if (!l.hook.trim()) fields.hook = "Hook is required.";
  if (!l.body.trim()) fields.body = "Body is required.";
  [l.takeaway1, l.takeaway2, l.takeaway3].forEach((t, i) => {
    if (!t.trim()) fields[`takeaways.${i}`] = `Key takeaway ${i + 1} is required.`;
  });
  if (!l.actionText.trim()) fields.actionText = "A practical action is required.";
  if (!l.rightsBasis) fields.rightsBasis = "Rights basis is missing. It is required before submitting.";
  if (l.requiresSources && l.sourcesCount === 0) fields.sources = "Sources are missing. Factual lessons need at least one source.";

  const errors: string[] = [];
  const missingTakeaways = [l.takeaway1, l.takeaway2, l.takeaway3].some((t) => !t.trim());
  for (const [k, msg] of Object.entries(fields)) {
    if (k.startsWith("takeaways.")) continue;
    errors.push(msg);
  }
  if (missingTakeaways) {
    // Keep the single, readable takeaway message (and its original position in the list).
    const pos = Math.max(0, ["topicId", "title", "hook", "body"].filter((k) => k in fields).length);
    errors.splice(pos, 0, "Exactly 3 key takeaways are required.");
  }

  const warnings: string[] = [];
  const wc = wordCount(l.body);
  if (l.body.trim() && (wc < 150 || wc > 250)) warnings.push(`Body is ${wc} words; the editorial target is 150-250.`);
  return { errors, warnings, fields };
}
