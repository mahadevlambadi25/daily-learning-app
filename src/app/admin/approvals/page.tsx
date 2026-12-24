import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ChevronRight, Inbox } from "lucide-react";
import { requirePageStaff } from "@/lib/auth/session";
import { listApprovalQueue, type QueueTab } from "@/server/admin-lessons";
import { LocalTime } from "@/components/local-time";
import { StatusBadge } from "@/components/admin/status-badge";
import { EmptyState } from "@/components/ui";

export const metadata: Metadata = { title: "Approval queue" };
export const dynamic = "force-dynamic";

const TABS: { key: QueueTab; label: string; action: (canReview: boolean, canPublish: boolean) => string }[] = [
  { key: "pending", label: "Pending review", action: (r) => (r ? "Review" : "View") },
  { key: "changes", label: "Changes requested", action: () => "View" },
  { key: "approved", label: "Approved", action: (_r, p) => (p ? "Publish" : "View") },
];

export default async function ApprovalQueuePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requirePageStaff();
  const { tab: rawTab } = await searchParams;
  const tab: QueueTab = rawTab === "changes" || rawTab === "approved" ? rawTab : "pending";
  const { items, counts } = await listApprovalQueue(tab);
  const current = TABS.find((t) => t.key === tab)!;
  const actionLabel = current.action(user.caps.canReview, user.caps.canPublish);

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Approval queue</h1>
      <p className="mt-1 text-muted">Lessons waiting for a reviewer, back with the author, or approved and ready to publish. Oldest first.</p>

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
        {items.length === 0 ? (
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
                  <th className="px-5 py-3 font-semibold">Submitted</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((l) => (
                  <tr key={l.id} className="group transition-colors hover:bg-surface-2/50">
                    <td className="max-w-sm px-5 py-4">
                      <Link href={`/admin/lessons/${l.id}`} className="font-semibold group-hover:text-accent">
                        {l.title}
                      </Link>
                      {l.feedback && tab === "changes" && <p className="mt-0.5 line-clamp-1 text-xs text-muted">“{l.feedback}”</p>}
                    </td>
                    <td className="px-5 py-4 text-muted">{l.topic}</td>
                    <td className="px-5 py-4">{l.author}</td>
                    <td className="px-5 py-4 whitespace-nowrap text-muted">
                      <LocalTime iso={l.submittedAt} />
                    </td>
                    <td className="px-5 py-4">
                      <StatusBadge status={l.status} />
                    </td>
                    <td className="px-5 py-4 text-right">
                      <Link href={`/admin/lessons/${l.id}`} className="inline-flex items-center gap-1 rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-bg hover:opacity-90" aria-label={`${actionLabel} ${l.title}`}>
                        {actionLabel} <ChevronRight className="size-4" aria-hidden />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {items.map((l) => (
                <li key={l.id}>
                  <Link href={`/admin/lessons/${l.id}`} className="block p-4 active:bg-surface-2/50">
                    <div className="flex items-center justify-between gap-2">
                      <StatusBadge status={l.status} />
                      <span className="truncate text-xs text-muted">{l.topic}</span>
                    </div>
                    <p className="mt-2 font-semibold">{l.title}</p>
                    <p className="mt-1 text-xs text-muted">
                      {l.author} · <LocalTime iso={l.submittedAt} />
                    </p>
                    <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-bg">
                      {actionLabel} <ChevronRight className="size-4" aria-hidden />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
