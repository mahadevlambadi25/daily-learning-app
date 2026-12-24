import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Inbox } from "lucide-react";
import { requirePageStaff } from "@/lib/auth/session";
import { canPerform } from "@/lib/lesson-workflow";
import { listApprovalQueue, type QueueTab } from "@/server/admin-lessons";
import { LocalTime } from "@/components/local-time";
import { QueueStatusActions } from "@/components/admin/queue-actions";
import { EmptyState } from "@/components/ui";

export const metadata: Metadata = { title: "Approval queue" };
export const dynamic = "force-dynamic";

const TABS: { key: QueueTab; label: string; timeLabel: string }[] = [
  { key: "pending", label: "Pending review", timeLabel: "Submitted" },
  { key: "changes", label: "Changes requested", timeLabel: "Submitted" },
  { key: "approved", label: "Approved", timeLabel: "Submitted" },
  { key: "published", label: "Published", timeLabel: "Published" },
];

export default async function ApprovalQueuePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requirePageStaff();
  const { tab: rawTab } = await searchParams;
  const tab: QueueTab = TABS.some((t) => t.key === rawTab) ? (rawTab as QueueTab) : "pending";
  const { items, counts } = await listApprovalQueue(tab);
  const current = TABS.find((t) => t.key === tab)!;

  // What THIS user may do with each lesson (the API re-checks on every click).
  const rows = items.map((l) => {
    const actors = { createdBy: l.createdBy, submittedBy: l.submittedBy };
    const ok = (a: "approve" | "request_changes") => canPerform(a, l.status, user.caps, actors, user.id).ok;
    return {
      ...l,
      // Publishing is a role right; the row only shows the button once the lesson is Approved, and the API re-checks status.
      can: { approve: ok("approve"), requestChanges: ok("request_changes"), publish: user.caps.canPublish },
      blockedReason: l.status === "in_review" && user.caps.canReview ? (canPerform("approve", l.status, user.caps, actors, user.id).reason ?? null) : null,
      when: tab === "published" && l.publishedAt ? l.publishedAt : l.submittedAt,
    };
  });
  const blockedReasonFor = (r: (typeof rows)[number]) => (r.can.approve ? null : r.blockedReason);

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Approval queue</h1>
      <p className="mt-1 text-muted">Review submitted lessons, approve them, and publish approved lessons to learners. Oldest first.</p>

      <div role="tablist" aria-label="Queue" className="no-scrollbar mt-6 flex gap-2 overflow-x-auto">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "pending" ? "/admin/approvals" : `/admin/approvals?tab=${t.key}`}
            role="tab"
            aria-selected={tab === t.key}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${tab === t.key ? "bg-ink text-bg" : "bg-surface text-muted hover:text-ink"}`}
          >
            {t.label} <span className="opacity-60">{counts[t.key]}</span>
          </Link>
        ))}
      </div>

      <div className="mt-4">
        {rows.length === 0 ? (
          <EmptyState icon={tab === "pending" ? <CheckCircle2 className="size-6" aria-hidden /> : <Inbox className="size-6" aria-hidden />} title={tab === "pending" ? "Nothing waiting for review" : "Nothing here"}>
            {tab === "pending" ? "You're all caught up. New submissions will appear here." : "Lessons will appear here as they move through the workflow."}
          </EmptyState>
        ) : (
          <div className="overflow-hidden rounded-3xl border border-line bg-surface">
            <table className="hidden w-full text-left text-sm md:table">
              <thead className="border-b border-line bg-surface-2/60 text-xs tracking-wider text-muted uppercase">
                <tr>
                  <th className="px-5 py-3 font-semibold">Lesson</th>
                  <th className="px-5 py-3 font-semibold">Topic</th>
                  <th className="px-5 py-3 font-semibold">Author</th>
                  <th className="px-5 py-3 font-semibold">{current.timeLabel}</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((l) => (
                  <tr key={l.id} className="group transition-colors hover:bg-surface-2/50">
                    <td className="max-w-sm px-5 py-4 align-top">
                      <Link href={`/admin/lessons/${l.id}`} className="font-semibold group-hover:text-accent">
                        {l.title}
                      </Link>
                      {l.feedback && tab === "changes" && <p className="mt-0.5 line-clamp-2 text-xs text-muted">“{l.feedback}”</p>}
                      {l.approver && tab === "approved" && <p className="mt-0.5 text-xs text-muted">Approved by {l.approver}</p>}
                    </td>
                    <td className="px-5 py-4 align-top text-muted">{l.topic}</td>
                    <td className="px-5 py-4 align-top">{l.author}</td>
                    <td className="px-5 py-4 align-top whitespace-nowrap text-muted">
                      <LocalTime iso={l.when} />
                    </td>
                    <QueueStatusActions variant="row" id={l.id} title={l.title} status={l.status} can={l.can} blockedReason={blockedReasonFor(l)} publishedAt={l.publishedAt} />
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((l) => (
                <li key={l.id} className="space-y-3 p-4">
                  <div>
                    <Link href={`/admin/lessons/${l.id}`} className="font-semibold">
                      {l.title}
                    </Link>
                    <p className="mt-1 text-xs text-muted">
                      {l.topic} · {l.author} · <LocalTime iso={l.when} />
                    </p>
                    {l.feedback && tab === "changes" && <p className="mt-1 line-clamp-2 text-xs text-muted">“{l.feedback}”</p>}
                  </div>
                  <QueueStatusActions variant="card" id={l.id} title={l.title} status={l.status} can={l.can} blockedReason={blockedReasonFor(l)} publishedAt={l.publishedAt} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
