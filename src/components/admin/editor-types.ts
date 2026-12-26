import type { LessonAction } from "@/lib/validation";

export type Source = { sourceTitle: string; sourceUrl: string; authorOrPublisher: string; accessedAt: string; rightsBasis: string; reviewerNote: string };
export type Question = { question: string; optionA: string; optionB: string; optionC: string; optionD: string; correctOption: "a" | "b" | "c" | "d"; explanation: string };

export type EditorLesson = {
  id?: string;
  status: string;
  topicId: string;
  title: string;
  hook: string;
  body: string;
  takeaways: [string, string, string];
  actionText: string;
  readTimeOverride: string;
  tags: string;
  editorNotes: string;
  rightsBasis: string;
  requiresSources: boolean;
  isRepeatable: boolean;
  sources: Source[];
  questions: Question[];
  scheduledAt: string | null;
  publishedAt: string | null;
};

export type EditorTopic = { id: string; name: string; slug: string; iconKey: string };

/** Who did what and when, already resolved to display names on the server. */
export type WorkflowInfo = {
  author: string | null;
  submittedAt: string | null;
  submittedBy: string | null;
  reviewer: string | null;
  reviewedAt: string | null;
  feedback: string | null;
  approvedAt: string | null;
  approver: string | null;
  /** The current approval was made with Admin Override (bypassing four-eyes). */
  approvedByOverride: boolean;
  publishedAt: string | null;
  publisher: string | null;
  scheduledAt: string | null;
};

/** What the current user may do with this lesson. The server re-checks every action. */
export type EditorAccess = {
  canAuthor: boolean;
  canReview: boolean;
  canPublish: boolean;
  /** Content fields are editable for this user in the lesson's current status. */
  canEdit: boolean;
  /** Workflow actions this user may perform right now. */
  permitted: LessonAction[];
  /** Why a reviewer can't decide on this lesson (e.g. they authored it). */
  reviewBlockedReason: string | null;
  /** Admin: may assign roles (used to point at Admin → Users when no reviewer exists). */
  canManageUsers: boolean;
  /** Why the content is read-only, when it is. */
  lockedReason: string | null;
};

export const EMPTY_WORKFLOW: WorkflowInfo = {
  author: null,
  submittedAt: null,
  submittedBy: null,
  reviewer: null,
  reviewedAt: null,
  feedback: null,
  approvedAt: null,
  approver: null,
  approvedByOverride: false,
  publishedAt: null,
  publisher: null,
  scheduledAt: null,
};
