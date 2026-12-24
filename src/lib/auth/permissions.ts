/**
 * Editorial permissions. Pure functions (no I/O) shared by the server (which enforces them) and
 * the UI (which only uses them to decide what to show).
 *
 * Roles (rows in the Role table):
 *   admin     full editorial rights: author, review and publish (but see self-approval below)
 *   editor    author: create, edit and submit lessons
 *   reviewer  approve a submitted lesson or request changes
 *   publisher publish / schedule / unpublish approved lessons
 */
export const STAFF_ROLES = ["admin", "editor", "reviewer", "publisher"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export type Capabilities = {
  /** Any back-office access (can open /admin lessons). */
  isStaff: boolean;
  canAuthor: boolean;
  canReview: boolean;
  canPublish: boolean;
};

export function capabilitiesFor(roles: readonly string[]): Capabilities {
  const has = (r: string) => roles.includes(r);
  const admin = has("admin");
  return {
    isStaff: STAFF_ROLES.some(has),
    canAuthor: admin || has("editor"),
    canReview: admin || has("reviewer"),
    canPublish: admin || has("publisher"),
  };
}

/**
 * Four-eyes rule: whoever created or submitted a lesson may not approve it. A single-admin
 * deployment can opt out with ALLOW_SELF_APPROVAL=true (the previous behaviour).
 */
export function selfApprovalAllowed(): boolean {
  return process.env.ALLOW_SELF_APPROVAL === "true";
}

export function isLessonAuthor(lesson: { createdBy: string | null; submittedBy: string | null }, userId: string): boolean {
  return lesson.createdBy === userId || lesson.submittedBy === userId;
}
