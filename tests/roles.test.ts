import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/api";
import { capabilitiesFor } from "@/lib/auth/permissions";
import { listUsersWithRoles, setUserRoles } from "@/server/roles";
import { applyLessonAction, createLesson } from "@/server/admin-lessons";
import { lessonInputSchema } from "@/lib/validation";
import { makeTopic, makeUser, resetDb } from "./helpers";

let current: { id: string; isAdmin: boolean; caps: ReturnType<typeof capabilitiesFor> } | null = null;
vi.mock("@/lib/auth/session", () => {
  const user = () => {
    if (!current) throw new ApiError(401, "unauthenticated", "Please sign in.");
    return current;
  };
  return {
    requireApiUser: async () => user(),
    requireApiAdmin: async () => {
      const u = user();
      if (!u.isAdmin) throw new ApiError(403, "forbidden", "Admin access required.");
      return u;
    },
  };
});
const signIn = (u: { id: string }, roles: string[]) => (current = { id: u.id, isAdmin: roles.includes("admin"), caps: capabilitiesFor(roles) });
const put = (body: unknown) => new Request("http://localhost/x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const rolesOf = async (id: string) => (await prisma.role.findMany({ where: { userId: id } })).map((r) => r.role).sort();

async function denied(p: Promise<unknown>, status: number) {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ApiError);
  expect((e as ApiError).status).toBe(status);
}

beforeEach(async () => {
  current = null;
  await resetDb();
});

describe("role management", () => {
  it("lets an admin grant and revoke editor/reviewer/publisher, keeping learner", async () => {
    const admin = await makeUser({ admin: true });
    const u = await makeUser();
    const r = await setUserRoles(admin.id, u.id, ["editor", "reviewer"], true);
    expect(r.added.sort()).toEqual(["editor", "reviewer"]);
    expect(await rolesOf(u.id)).toEqual(["editor", "learner", "reviewer"]);
    const r2 = await setUserRoles(admin.id, u.id, ["publisher"], true);
    expect(r2).toMatchObject({ added: ["publisher"] });
    expect(r2.removed.sort()).toEqual(["editor", "reviewer"]);
    await setUserRoles(admin.id, u.id, [], true);
    expect(await rolesOf(u.id)).toEqual(["learner"]);
  });

  it("takes effect immediately for the editorial workflow", async () => {
    const admin = await makeUser({ admin: true });
    const t = await makeTopic();
    const u = await makeUser();
    const input = lessonInputSchema.parse({ topicId: t.id, title: "T" });
    await denied(createLesson(input, u.id), 403);
    await setUserRoles(admin.id, u.id, ["editor"], true);
    const l = await createLesson(input, u.id);
    await setUserRoles(admin.id, u.id, [], true);
    await denied(applyLessonAction(l.id, "archive", u.id), 403);
  });

  it("requires explicit confirmation and rejects bad roles", async () => {
    const admin = await makeUser({ admin: true });
    const u = await makeUser();
    await denied(setUserRoles(admin.id, u.id, ["editor"], false), 400);
    await denied(setUserRoles(admin.id, u.id, ["admin"], true), 400);
    await denied(setUserRoles(admin.id, u.id, ["superuser"], true), 400);
    expect(await rolesOf(u.id)).toEqual(["learner"]);
  });

  it("is admin only, even for reviewers and publishers", async () => {
    const u = await makeUser();
    for (const roles of [["editor"], ["reviewer"], ["publisher"], []]) {
      const actor = await makeUser({ roles });
      await denied(setUserRoles(actor.id, u.id, ["publisher"], true), 403);
      await denied(listUsersWithRoles(actor.id), 403);
    }
    expect(await rolesOf(u.id)).toEqual(["learner"]);
  });

  it("protects admins and prevents changing your own roles", async () => {
    const a1 = await makeUser({ admin: true });
    const a2 = await makeUser({ admin: true });
    await denied(setUserRoles(a1.id, a2.id, [], true), 409);
    await denied(setUserRoles(a1.id, a1.id, ["editor"], true), 403);
    expect(await rolesOf(a2.id)).toEqual(["admin", "learner"]);
    await denied(setUserRoles(a1.id, "missing", [], true), 404);
  });

  it("signs a demoted user out and audits every change", async () => {
    const admin = await makeUser({ admin: true });
    const u = await makeUser({ roles: ["reviewer"] });
    await prisma.session.create({ data: { tokenHash: "h1", userId: u.id, expiresAt: new Date(Date.now() + 1e6) } });
    await setUserRoles(admin.id, u.id, [], true);
    expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityType: "user", entityId: u.id, action: "roles_changed" } });
    expect(log.actorId).toBe(admin.id);
    expect(JSON.parse(log.details)).toMatchObject({ removed: ["reviewer"] });
  });

  it("lists users with roles and searches by email", async () => {
    const admin = await makeUser({ admin: true });
    const u = await makeUser({ roles: ["editor"] });
    const res = await listUsersWithRoles(admin.id, { q: u.email });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ email: u.email, roles: ["editor"], isAdmin: false });
    expect((await listUsersWithRoles(admin.id)).items.find((i) => i.id === admin.id)?.isAdmin).toBe(true);
  });

  it("enforces the same rules over HTTP", async () => {
    const admin = await makeUser({ admin: true });
    const reviewer = await makeUser({ roles: ["reviewer"] });
    const target = await makeUser();
    const { PUT } = await import("@/app/api/admin/users/[id]/roles/route");
    const { GET } = await import("@/app/api/admin/users/route");
    current = null;
    expect((await PUT(put({ roles: ["editor"], confirm: true }), ctx(target.id))).status).toBe(401);
    signIn(reviewer, ["reviewer"]);
    expect((await PUT(put({ roles: ["editor"], confirm: true }), ctx(target.id))).status).toBe(403);
    expect((await GET(new Request("http://localhost/api/admin/users"), undefined)).status).toBe(403);
    signIn(admin, ["admin"]);
    expect((await PUT(put({ roles: ["editor"] }), ctx(target.id))).status).toBe(400);
    expect((await PUT(put({ roles: ["editor"], confirm: true }), ctx(target.id))).status).toBe(200);
    expect(await rolesOf(target.id)).toEqual(["editor", "learner"]);
    const list = await (await GET(new Request("http://localhost/api/admin/users"), undefined)).json();
    expect(list.meta.total).toBe(3);
  });
});
