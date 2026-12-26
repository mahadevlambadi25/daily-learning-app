"use client";

import Link from "next/link";
import { useState } from "react";
import { CheckCircle2, ExternalLink, Lock, Rocket } from "lucide-react";
import { api } from "@/lib/client-api";
import { REVIEW_COMMENT_MAX } from "@/lib/validation";
import { Alert, Button, buttonClass, FieldError, Label, Textarea } from "../ui";
import { ConfirmDialog } from "./confirm-dialog";
import { StatusBadge } from "./status-badge";

type Props = {
  id: string;
  title: string;
  status: string;
  /** Computed on the server from the user's roles; the API re-checks every action. */
  can: { approve: boolean; requestChanges: boolean; publish: boolean };
  /** Why a reviewer can't decide (e.g. they created the lesson). */
  blockedReason: string | null;
  /** Admins get a link to assign a reviewer when nobody else can review. */
  canManageUsers?: boolean;
  publishedAt: string | null;
  /** Server-checked: learners can open it right now. */
  isLive?: boolean;
  /** "row" = table cells, "card" = stacked layout for phones. */
  variant: "row" | "card";
};

type Live = { live: boolean; lessonPath?: string } | undefined;
const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Status badge + the actions this user may take, with in-place results (no page reload). */
export function QueueStatusActions({ id, title, status: initialStatus, can, blockedReason, canManageUsers, publishedAt: initialPublished, isLive, variant }: Props) {
  const [status, setStatus] = useState(initialStatus);
  const [publishedAt, setPublishedAt] = useState(initialPublished);
  const [live, setLive] = useState<Live>();
  const [dialog, setDialog] = useState<null | "changes" | "publish">(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function act(action: "approve" | "request_changes" | "publish", body: Record<string, unknown> = {}) {
    setBusy(action);
    setError(null);
    const res = await api<{ status: string; publishedAt?: string; live?: Live }>(`/api/admin/lessons/${id}/status`, { method: "POST", body: { action, ...body } });
    setBusy(null);
    if (!res.ok) {
      setError(res.message);
      return false;
    }
    setStatus(res.data.status);
    if (action === "approve") setNote("Approved. A publisher can now make it public.");
    if (action === "request_changes") setNote("Sent back to the author with your feedback.");
    if (action === "publish") {
      setPublishedAt(res.data.publishedAt ?? new Date().toISOString());
      setLive(res.data.live);
    }
    return true;
  }

  const badge = <StatusBadge status={status} />;
  const lessonHref = `/admin/lessons/${id}`;
  // Pending lessons are opened with "Review"; everything else is just opened.
  const openLabel = status === "in_review" ? "Review" : status === "published" ? "View lesson" : "Open lesson";

  const actions = (
    <div className="space-y-2">
      {status === "in_review" && can.approve && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => act("approve")} loading={busy === "approve"} disabled={!!busy} aria-label={`Approve ${title}`}>
            <CheckCircle2 className="size-4" aria-hidden /> Approve
          </Button>
          {can.requestChanges && (
            <Button variant="secondary" onClick={() => setDialog("changes")} disabled={!!busy} aria-label={`Request changes to ${title}`}>
              Request Changes
            </Button>
          )}
        </div>
      )}
      {status === "in_review" && !can.approve && blockedReason && (
        <div className="space-y-2">
          {/* Visible but disabled: the four-eyes rule says someone else must approve this one. */}
          <div className="flex flex-wrap gap-2">
            <Button disabled title={blockedReason} aria-label={`Approve ${title} (not allowed: you created it)`}>
              <CheckCircle2 className="size-4" aria-hidden /> Approve
            </Button>
            <Button variant="secondary" disabled title={blockedReason} aria-label={`Request changes to ${title} (not allowed: you created it)`}>
              Request Changes
            </Button>
          </div>
          <p className="flex items-start gap-1.5 text-xs text-muted">
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {blockedReason}
          </p>
          {canManageUsers && (
            <div className="flex flex-col gap-1">
              <Link href="/admin/users" className="text-xs font-semibold text-accent underline-offset-2 hover:underline">
                Assign a Reviewer in Admin → Users
              </Link>
              <Link href={lessonHref} className="text-xs font-semibold text-amber-800 underline-offset-2 hover:underline dark:text-amber-200">
                Or open the lesson to use Admin Override
              </Link>
            </div>
          )}
        </div>
      )}
      {status === "in_review" && !can.approve && !blockedReason && <p className="text-xs text-muted">Waiting for a reviewer.</p>}

      {status === "approved" && can.publish && (
        <Button onClick={() => setDialog("publish")} disabled={!!busy} aria-label={`Publish ${title}`}>
          <Rocket className="size-4" aria-hidden /> Publish Lesson
        </Button>
      )}
      {status === "approved" && !can.publish && <p className="text-xs text-muted">Approved. Waiting for a publisher.</p>}

      {status === "published" && publishedAt && (
        <div className="space-y-0.5 text-xs">
          {(live?.live || (isLive && !live)) ? (
            <p className="inline-flex items-center gap-1.5 font-semibold text-success">
              <span className="size-2 rounded-full bg-success" aria-hidden /> Live
            </p>
          ) : (
            <p className="font-semibold text-accent">Published, but not reachable by learners (inactive topic)</p>
          )}
          <p className="text-muted">
            Published {fmt(publishedAt)}
            {live?.live && " · verified live for learners"}
          </p>
        </div>
      )}
      {status === "published" && live?.live && live.lessonPath && (
        <Link href={live.lessonPath} className="inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline">
          View as a learner <ExternalLink className="size-3.5" aria-hidden />
        </Link>
      )}
      {note && status !== "published" && (
        <p className="text-xs font-semibold text-success" role="status">
          {note}
        </p>
      )}
      {error && (
        <Alert tone="error" className="text-xs">
          {error}
        </Alert>
      )}
      <Link href={lessonHref} aria-label={`${openLabel} ${title}`} className={buttonClass("secondary", "sm", "w-fit")}>
        {openLabel}
      </Link>
    </div>
  );

  const dialogs = (
    <>
      {dialog === "changes" && (
        <ConfirmDialog
          title="Request changes"
          confirmLabel="Send feedback"
          busy={busy === "request_changes"}
          confirmDisabled={!comment.trim()}
          onCancel={() => {
            setDialog(null);
            setError(null);
          }}
          onConfirm={async () => {
            if (await act("request_changes", { comment })) {
              setDialog(null);
              setComment("");
            }
          }}
        >
          <p className="font-semibold break-words">{title}</p>
          <div>
            <Label htmlFor={`rc-${id}-${variant}`}>What needs to change?</Label>
            <Textarea id={`rc-${id}-${variant}`} rows={4} maxLength={REVIEW_COMMENT_MAX} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Be specific so the author can fix it in one pass." />
            <FieldError>{error}</FieldError>
          </div>
        </ConfirmDialog>
      )}
      {dialog === "publish" && (
        <ConfirmDialog
          title="Publish this lesson?"
          confirmLabel="Publish now"
          busy={busy === "publish"}
          onCancel={() => {
            setDialog(null);
            setError(null);
          }}
          onConfirm={async () => {
            if (await act("publish")) setDialog(null);
          }}
        >
          <p className="font-semibold break-words">{title}</p>
          <p className="text-muted">It becomes visible to all learners right away. You can unpublish it later from the lesson page.</p>
          {error && <Alert tone="error">{error}</Alert>}
        </ConfirmDialog>
      )}
    </>
  );

  if (variant === "card") {
    return (
      <div className="space-y-3">
        <div>{badge}</div>
        {actions}
        {dialogs}
      </div>
    );
  }
  return (
    <>
      <td className="px-5 py-4 align-top">{badge}</td>
      <td className="px-5 py-4 text-right align-top">
        <div className="flex justify-end">{actions}</div>
        {dialogs}
      </td>
    </>
  );
}
