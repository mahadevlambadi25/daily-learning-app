import { History, MessageSquare } from "lucide-react";
import { ACTION_LABELS } from "@/lib/lesson-workflow";
import type { LessonAction } from "@/lib/validation";
import type { AuditEntry } from "@/server/admin-lessons";
import { LocalTime } from "../local-time";
import { cn } from "../ui";

const EXTRA_LABELS: Record<string, string> = {
  create: "Created",
  update: "Edited",
  comment: "Comment",
  ADMIN_OVERRIDE_APPROVAL: "Approved via Admin Override",
  auto_publish: "Auto-published (schedule)",
  ai_draft: "AI draft generated",
};

const PAST: Partial<Record<LessonAction, string>> = {
  submit: "Submitted for approval",
  approve: "Approved",
  request_changes: "Requested changes",
  publish: "Published",
  schedule: "Scheduled",
  return_to_draft: "Returned to draft",
  unpublish: "Unpublished",
  archive: "Archived",
  restore: "Restored to draft",
};

function label(action: string) {
  return PAST[action as LessonAction] ?? EXTRA_LABELS[action] ?? ACTION_LABELS[action as LessonAction] ?? action.replace(/_/g, " ");
}

/** Audit trail: every status change and internal comment, with who and when. */
export function ReviewHistory({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) return null;
  return (
    <section aria-labelledby="history-h">
      <h2 id="history-h" className="flex items-center gap-2 text-sm font-semibold">
        <History className="size-4" aria-hidden /> History &amp; internal comments
      </h2>
      <ol className="mt-3 space-y-3 text-sm">
        {entries.map((a) => (
          <li key={a.id} className={cn("rounded-2xl", a.action === "ADMIN_OVERRIDE_APPROVAL" ? "bg-amber-50 p-3 dark:bg-amber-950/30" : a.comment ? "bg-surface-2/70 p-3" : "")}>
            <div className="flex items-start justify-between gap-3">
              <span className="flex items-center gap-1.5 font-medium">
                {a.action === "comment" && <MessageSquare className="size-3.5 text-muted" aria-hidden />}
                {label(a.action)}
              </span>
              <LocalTime iso={a.createdAt} className="shrink-0 text-xs text-muted" />
            </div>
            {a.actor && <p className="text-xs text-muted">{a.actor}</p>}
            {a.comment && <p className="mt-1.5 whitespace-pre-wrap">{a.comment}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
