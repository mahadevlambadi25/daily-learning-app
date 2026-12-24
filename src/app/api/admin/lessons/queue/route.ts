import { ok, route } from "@/lib/api";
import { requireApiStaff } from "@/lib/auth/session";
import { listApprovalQueue, type QueueTab } from "@/server/admin-lessons";

/** GET /api/admin/lessons/queue?tab=pending|changes|approved|published: the approval queue. */
export const GET = route(async (req) => {
  await requireApiStaff();
  const tab = new URL(req.url).searchParams.get("tab");
  const result = await listApprovalQueue(tab === "changes" || tab === "approved" || tab === "published" ? (tab as QueueTab) : "pending");
  return ok(result.items, { meta: { counts: result.counts } });
});
