"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Eye, Lock, MessageSquare, Save, Send, ShieldAlert, Trash2 } from "lucide-react";
import { ACTION_LABELS } from "@/lib/lesson-workflow";
import { REVIEW_COMMENT_MAX, type LessonAction } from "@/lib/validation";
import { LocalTime } from "../local-time";
import { Alert, Button, Card, cn, FieldError, Input, Label, Textarea } from "../ui";
import type { EditorAccess, WorkflowInfo } from "./editor-types";
import { StatusBadge } from "./status-badge";

export type ActionExtra = { comment?: string; scheduledAt?: string; confirmed?: boolean };
export type FlashMessage = { tone: "success" | "error"; text: string; href?: string; hrefLabel?: string };

type Props = {
  lessonId?: string;
  status: string;
  dirty: boolean;
  busy: string | null;
  message: FlashMessage | null;
  access: EditorAccess;
  workflow: WorkflowInfo;
  issues: { errors: string[]; warnings: string[] };
  scheduleAt: string;
  onScheduleAt: (v: string) => void;
  deletable: boolean;
  onSave: () => void;
  onPreview: () => void;
  onAction: (action: LessonAction, extra?: ActionExtra) => void;
  onComment: (comment: string) => Promise<boolean>;
  onDelete: () => void;
};

const SECONDARY: LessonAction[] = ["return_to_draft", "unpublish", "archive", "restore", "cancel_schedule"];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-right font-medium break-words">{children}</dd>
    </div>
  );
}

const BANNERS: Record<string, { title: string; tone: string }> = {
  draft: { title: "Draft", tone: "bg-surface-2" },
  in_review: { title: "Pending review", tone: "bg-amber-100 dark:bg-amber-900/30" },
  changes_requested: { title: "Changes requested", tone: "bg-danger-soft" },
  approved: { title: "Approved", tone: "bg-violet-100 dark:bg-violet-900/30" },
  scheduled: { title: "Scheduled", tone: "bg-sky-100 dark:bg-sky-900/30" },
  published: { title: "Published", tone: "bg-success-soft" },
  archived: { title: "Archived", tone: "bg-surface-2" },
};

/** One glance: what state the lesson is in, who did it, and when. */
function StatusBanner({ status, w }: { status: string; w: WorkflowInfo }) {
  const b = BANNERS[status] ?? BANNERS.draft;
  const detail: Record<string, React.ReactNode> = {
    draft: "Only you and other editors can see this.",
    in_review: "Waiting for a reviewer to approve it or request changes.",
    changes_requested: "Edit the lesson and resubmit it for approval.",
    approved: (
      <>
        {w.approver ? `Approved by ${w.approver}` : "Approved"}
        {w.approvedByOverride ? " via Admin Override" : ""}
        {w.approvedAt && (
          <>
            {" on "}
            <LocalTime iso={w.approvedAt} />
          </>
        )}
        . Ready to publish.
      </>
    ),
    scheduled: w.scheduledAt ? (
      <>
        Goes live <LocalTime iso={w.scheduledAt} />.
      </>
    ) : (
      "Scheduled."
    ),
    published: w.publishedAt ? (
      <>
        Live for learners since <LocalTime iso={w.publishedAt} />.
      </>
    ) : (
      "Live for learners."
    ),
    archived: "No longer shown to learners.",
  };
  return (
    <div className={cn("rounded-2xl px-4 py-3", b.tone)} aria-live="polite">
      <p className="font-display text-lg leading-tight font-semibold">{b.title}</p>
      <p className="mt-0.5 text-sm text-muted">{detail[status]}</p>
    </div>
  );
}

/** The sticky right-hand panel: status, who/when, and only the actions this user may take. */
export function PublishingPanel(p: Props) {
  const { access, workflow: w, status, busy } = p;
  const [reviewComment, setReviewComment] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);

  const can = (a: LessonAction) => access.permitted.includes(a);
  const isNew = !p.lessonId;
  const showSave = access.canEdit;
  const canReviewNow = can("approve") || can("request_changes");
  // Reviewers who are blocked (e.g. they wrote the lesson) still SEE Approve / Request Changes, disabled, with the reason.
  const reviewBlocked = !canReviewNow && status === "in_review" && access.canReview && !!access.reviewBlockedReason;
  const showReview = canReviewNow || reviewBlocked;
  const canOverride = can("admin_override_approve");
  const canPublishNow = can("publish") || can("schedule");
  const canReschedule = can("reschedule");
  const secondary = SECONDARY.filter(can);
  const hasIssues = p.issues.errors.length > 0;

  function requestChanges() {
    if (!reviewComment.trim()) {
      setCommentError("Feedback is required when requesting changes.");
      return;
    }
    setCommentError(null);
    p.onAction("request_changes", { comment: reviewComment });
  }

  async function addComment() {
    if (!reviewComment.trim()) {
      setCommentError("Write a comment first.");
      return;
    }
    setCommentError(null);
    if (await p.onComment(reviewComment)) setReviewComment("");
  }

  return (
    <Card className="space-y-5 p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-muted">Publishing</h2>
        <StatusBadge status={isNew ? "draft" : status} />
      </div>

      <StatusBanner status={isNew ? "draft" : status} w={w} />

      {p.message && (
        <Alert tone={p.message.tone === "success" ? "success" : "error"}>
          {p.message.text}
          {p.message.href && (
            <>
              {" "}
              <Link href={p.message.href} className="font-semibold underline">
                {p.message.hrefLabel ?? "Open"}
              </Link>
            </>
          )}
        </Alert>
      )}

      {/* Reviewer feedback the author needs to act on */}
      {status === "changes_requested" && w.feedback && (
        <div className="rounded-2xl border border-danger/30 bg-danger-soft/60 p-4 text-sm">
          <p className="flex items-center gap-1.5 font-semibold text-danger">
            <MessageSquare className="size-4" aria-hidden /> Changes requested
          </p>
          <p className="mt-1.5 whitespace-pre-wrap">{w.feedback}</p>
          {w.reviewer && <p className="mt-2 text-xs text-muted">{w.reviewer}{w.reviewedAt && <> · <LocalTime iso={w.reviewedAt} /></>}</p>}
        </div>
      )}

      {access.lockedReason && !access.canEdit && (
        <p className="flex items-start gap-2 rounded-2xl bg-surface-2 px-3.5 py-3 text-sm text-muted">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden /> {access.lockedReason}
        </p>
      )}

      {/* Primary author actions */}
      <div className="grid gap-2">
        {showSave && (
          <Button variant="secondary" onClick={p.onSave} loading={busy === "save"} disabled={!!busy || (!p.dirty && !isNew)}>
            <Save className="size-4" aria-hidden /> Save Draft
          </Button>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={p.onPreview} className="flex-1">
            <Eye className="size-4" aria-hidden /> Preview
          </Button>
          {p.lessonId && (
            <Link href={`/admin/lessons/${p.lessonId}/preview`} target="_blank" aria-label="Open full preview in a new tab" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line hover:bg-surface-2">
              <ExternalLink className="size-4" aria-hidden />
            </Link>
          )}
        </div>
        {can("submit") && (
          <Button onClick={() => p.onAction("submit")} loading={busy === "submit"} disabled={!!busy}>
            <Send className="size-4" aria-hidden /> {status === "changes_requested" ? "Resubmit for Approval" : "Submit for Approval"}
          </Button>
        )}
        {can("submit") && hasIssues && (
          <p className="flex items-start gap-2 text-xs text-muted">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden />
            {p.issues.errors.length} thing{p.issues.errors.length === 1 ? "" : "s"} to complete before this can be submitted.
          </p>
        )}
        {can("submit") && !hasIssues && (
          <p className="flex items-center gap-2 text-xs text-success">
            <CheckCircle2 className="size-3.5" aria-hidden /> Complete and ready to submit.
          </p>
        )}
      </div>

      {/* Reviewer */}
      {showReview && (
        <div className="space-y-3 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Review</h3>
          {reviewBlocked && (
            <div className="space-y-1.5 rounded-2xl bg-surface-2 px-3.5 py-3 text-sm text-muted">
              <p className="flex items-start gap-2">
                <Lock className="mt-0.5 size-4 shrink-0" aria-hidden /> {access.reviewBlockedReason}
              </p>
              {access.canManageUsers && (
                <Link href="/admin/users" className="inline-block font-semibold text-accent underline-offset-2 hover:underline">
                  Assign a Reviewer in Admin → Users
                </Link>
              )}
            </div>
          )}
          <div>
            <Label htmlFor="review-comment" className="text-xs">
              Internal review comment <span className="font-normal text-muted">(never shown to learners)</span>
            </Label>
            <Textarea
              id="review-comment"
              rows={3}
              maxLength={REVIEW_COMMENT_MAX}
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              disabled={reviewBlocked}
              aria-invalid={!!commentError || undefined}
              placeholder="Required if you request changes."
            />
            <FieldError>{commentError}</FieldError>
          </div>
          <div className="grid gap-2">
            {(can("approve") || reviewBlocked) && (
              <Button onClick={() => p.onAction("approve", { comment: reviewComment })} loading={busy === "approve"} disabled={!!busy || reviewBlocked} title={reviewBlocked ? access.reviewBlockedReason ?? undefined : undefined}>
                <CheckCircle2 className="size-4" aria-hidden /> Approve
              </Button>
            )}
            {(can("request_changes") || reviewBlocked) && (
              <Button variant="secondary" onClick={requestChanges} loading={busy === "request_changes"} disabled={!!busy || reviewBlocked} title={reviewBlocked ? access.reviewBlockedReason ?? undefined : undefined}>
                Request Changes
              </Button>
            )}
            <Button variant="ghost" onClick={addComment} loading={busy === "comment"} disabled={!!busy}>
              <MessageSquare className="size-4" aria-hidden /> Add comment only
            </Button>
          </div>
        </div>
      )}
      {/* Admin Override: visually separate from normal approval, admins only (the server re-checks the role) */}
      {canOverride && (
        <div className="space-y-2.5 rounded-2xl border-2 border-amber-400/70 bg-amber-50 p-4 dark:border-amber-500/50 dark:bg-amber-950/30">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-900 dark:text-amber-200">
            <ShieldAlert className="size-4" aria-hidden /> Admin Override Approval
          </h3>
          <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
            Approve without a second reviewer. This <strong>bypasses the four-eyes rule</strong> and is recorded in the audit log as an override.
          </p>
          <Button
            variant="secondary"
            className="w-full border-amber-500 text-amber-900 hover:bg-amber-100 dark:text-amber-100 dark:hover:bg-amber-900/40"
            onClick={() => p.onAction("admin_override_approve")}
            loading={busy === "admin_override_approve"}
            disabled={!!busy}
          >
            <ShieldAlert className="size-4" aria-hidden /> Admin Override Approval
          </Button>
        </div>
      )}
      {!canReviewNow && status === "in_review" && !access.canReview && (
        <p className="text-sm text-muted">Waiting for a reviewer to approve or request changes.</p>
      )}

      {/* Publisher (only when approved) */}
      {(canPublishNow || canReschedule) && (
        <div className="space-y-3 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">{status === "scheduled" ? "Scheduled" : "Publish"}</h3>
          {can("publish") && (
            <Button onClick={() => p.onAction("publish")} loading={busy === "publish"} disabled={!!busy}>
              Publish Lesson
            </Button>
          )}
          {(can("schedule") || canReschedule) && (
            <div className="space-y-2">
              <Label htmlFor="scheduleAt" className="text-xs">
                {canReschedule ? "Reschedule for" : "Or schedule for"} <span className="font-normal text-muted">(your local time)</span>
              </Label>
              <Input id="scheduleAt" type="datetime-local" value={p.scheduleAt} onChange={(e) => p.onScheduleAt(e.target.value)} className="h-10" />
              <Button
                variant="secondary"
                onClick={() => p.onAction(canReschedule ? "reschedule" : "schedule")}
                loading={busy === "schedule" || busy === "reschedule"}
                disabled={!!busy || !p.scheduleAt}
              >
                {canReschedule ? ACTION_LABELS.reschedule : ACTION_LABELS.schedule}
              </Button>
            </div>
          )}
        </div>
      )}
      {status === "approved" && !canPublishNow && (
        <p className="border-t border-line pt-4 text-sm text-muted">Approved. A publisher can now publish this lesson.</p>
      )}

      {secondary.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {secondary.map((a) => (
            <Button
              key={a}
              variant="ghost"
              size="sm"
              className={cn(a === "archive" || a === "unpublish" ? "text-danger" : undefined)}
              onClick={() => p.onAction(a)}
              loading={busy === a}
              disabled={!!busy}
            >
              {ACTION_LABELS[a]}
            </Button>
          ))}
        </div>
      )}

      {/* Who and when */}
      {!isNew && (
        <dl className="divide-y divide-line border-t border-line pt-2">
          <Row label="Author">{w.author ?? "Unknown"}</Row>
          {w.submittedAt && (
            <Row label="Submitted">
              <LocalTime iso={w.submittedAt} />
            </Row>
          )}
          {w.reviewer && (
            <Row label="Reviewer">
              {w.reviewer}
              {w.reviewedAt && (
                <span className="block text-xs font-normal text-muted">
                  <LocalTime iso={w.reviewedAt} />
                </span>
              )}
            </Row>
          )}
          {w.approvedAt && (
            <Row label="Approved">
              <LocalTime iso={w.approvedAt} />
              {w.approver && <span className="block text-xs font-normal text-muted">by {w.approver}</span>}
              {w.approvedByOverride ? (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
                  <ShieldAlert className="size-3" aria-hidden /> Admin Override
                </span>
              ) : (
                <span className="block text-xs font-normal text-muted">Reviewer approval</span>
              )}
            </Row>
          )}
          {w.scheduledAt && status === "scheduled" && (
            <Row label="Goes live">
              <LocalTime iso={w.scheduledAt} />
            </Row>
          )}
          {w.publishedAt && status === "published" && (
            <Row label="Published">
              <LocalTime iso={w.publishedAt} />
              {w.publisher && <span className="block text-xs font-normal text-muted">by {w.publisher}</span>}
            </Row>
          )}
        </dl>
      )}
      {status === "approved" && w.feedback && (
        <p className="rounded-2xl bg-surface-2 px-3.5 py-3 text-sm">
          <span className="font-semibold">Reviewer note: </span>
          {w.feedback}
        </p>
      )}

      {p.deletable && (
        <Button variant="ghost" className="w-full text-danger" onClick={p.onDelete} loading={busy === "delete"} disabled={!!busy}>
          <Trash2 className="size-4" aria-hidden /> Delete permanently
        </Button>
      )}
      <p className="text-xs text-muted">AI may assist drafting, but every lesson needs human review and approval before it reaches learners.</p>
    </Card>
  );
}
