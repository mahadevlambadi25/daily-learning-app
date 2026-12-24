import { ok, route } from "@/lib/api";
import { requireApiAdmin } from "@/lib/auth/session";
import { listUsersWithRoles } from "@/server/roles";

/** GET /api/admin/users?q=&page= : users and their staff roles. Admin only. */
export const GET = route(async (req) => {
  const admin = await requireApiAdmin();
  const p = new URL(req.url).searchParams;
  const r = await listUsersWithRoles(admin.id, { q: p.get("q") ?? undefined, page: Number(p.get("page")) || 1 });
  return ok(r.items, { meta: { total: r.total, page: r.page, pageCount: r.pageCount } });
});
