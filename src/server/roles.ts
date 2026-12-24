import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/api";

/** Roles an admin may grant or revoke here. "admin" is deliberately excluded (CLI only). */
export const ASSIGNABLE_ROLES = ["editor", "reviewer", "publisher"] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export const USERS_PAGE_SIZE = 20;

async function requireAdminActor(actorId: string) {
  const isAdmin = (await prisma.role.count({ where: { userId: actorId, role: "admin" } })) > 0;
  if (!isAdmin) throw new ApiError(403, "forbidden", "Only admins can manage roles.");
}

function normalizeQuery(q: string) {
  return q.trim();
}

/** Users with their staff roles, for the role-management screen. Admin only. */
export async function listUsersWithRoles(actorId: string, opts: { q?: string; page?: number } = {}) {
  await requireAdminActor(actorId);
  const page = Math.max(1, opts.page ?? 1);
  const isPostgres = /^postgres(ql)?:/i.test(process.env.DATABASE_URL ?? "");
  const q = normalizeQuery(opts.q ?? "");
  const where: Prisma.UserWhereInput = q ? { email: (isPostgres ? { contains: q, mode: "insensitive" } : { contains: q }) as Prisma.StringFilter } : {};
  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: [{ email: "asc" }],
      skip: (page - 1) * USERS_PAGE_SIZE,
      take: USERS_PAGE_SIZE,
      select: { id: true, email: true, createdAt: true, profile: { select: { displayName: true } }, roles: { select: { role: true } } },
    }),
    prisma.user.count({ where }),
  ]);
  return {
    items: rows.map((u) => {
      const roles = u.roles.map((r) => r.role);
      return {
        id: u.id,
        email: u.email,
        name: u.profile?.displayName ?? null,
        isAdmin: roles.includes("admin"),
        roles: ASSIGNABLE_ROLES.filter((r) => roles.includes(r)),
        createdAt: u.createdAt.toISOString(),
      };
    }),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / USERS_PAGE_SIZE)),
  };
}

/**
 * Sets a user's editor/reviewer/publisher roles to exactly `roles` (empty = Learner only).
 * Server-enforced: admin actor only, explicit confirmation, never yourself, never touches the
 * admin role, always keeps the learner role. Written to the audit log.
 */
export async function setUserRoles(actorId: string, targetId: string, roles: readonly string[], confirmed: boolean) {
  await requireAdminActor(actorId);
  if (!confirmed) throw new ApiError(400, "confirmation_required", "Confirm the permission change before saving.");
  if (actorId === targetId) throw new ApiError(403, "forbidden", "You can't change your own roles. Ask another admin.");
  const wanted = new Set(roles);
  for (const r of wanted) {
    if (!(ASSIGNABLE_ROLES as readonly string[]).includes(r)) throw new ApiError(400, "validation_error", `"${r}" can't be assigned here.`, { roles: `"${r}" can't be assigned here.` });
  }
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, email: true, roles: { select: { role: true } } } });
  if (!target) throw new ApiError(404, "not_found", "User not found.");
  const before = target.roles.map((r) => r.role);
  if (before.includes("admin")) throw new ApiError(409, "invalid_state", "Admin accounts are managed from the server (npm run admin:create), not here.");

  const current = new Set(before.filter((r) => (ASSIGNABLE_ROLES as readonly string[]).includes(r)));
  const add = [...wanted].filter((r) => !current.has(r));
  const remove = [...current].filter((r) => !wanted.has(r));
  if (add.length || remove.length || !before.includes("learner")) {
    await prisma.$transaction([
      prisma.role.upsert({ where: { userId_role: { userId: targetId, role: "learner" } }, create: { userId: targetId, role: "learner" }, update: {} }),
      ...add.map((role) => prisma.role.create({ data: { userId: targetId, role } })),
      ...(remove.length ? [prisma.role.deleteMany({ where: { userId: targetId, role: { in: remove } } })] : []),
      // Staff sessions are capped at 24h; a demoted user loses access on their next request because
      // roles are read fresh. Revoke sessions on demotion so nothing lingers.
      ...(remove.length && !wanted.size ? [prisma.session.deleteMany({ where: { userId: targetId } })] : []),
    ]);
  }
  await prisma.auditLog.create({
    data: { actorId, action: "roles_changed", entityType: "user", entityId: targetId, details: JSON.stringify({ email: target.email, added: add, removed: remove }) },
  });
  return { id: targetId, roles: ASSIGNABLE_ROLES.filter((r) => wanted.has(r)), added: add, removed: remove };
}
