import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/api";
import { capabilitiesFor } from "@/lib/auth/permissions";
import { ADMIN_OVERRIDE_WARNING, canPerform, needsConfirmation, permittedActions } from "@/lib/lesson-workflow";
import { lessonActionSchema, lessonInputSchema } from "@/lib/validation";
import { applyLessonAction, approvedByOverride, createLesson, getAuditTrail, listApprovalQueue } from "@/server/admin-lessons";
import { makeLesson, makeTopic, makeUser, resetDb } from "./helpers";

// API-level tests: the session is mocked, routes + service + DB are real.
let current: { id: string; caps: ReturnType<typeof capabilitiesFor>; isAdmin: boolean } | null = null;
vi.mock("@/lib/auth/session", () => {
  const user = () => {
    if (!current) throw new ApiError(401, "unauthenticated", "Please sign in.");
    return current;
  };
  return {
    requireApiUser: async () => user(),
    requireApiStaff: async () => {
      const u = user();
      if (!u.caps.isStaff) throw new ApiError(403, "forbidden", "Editorial access required.");
      return u;
    },
  };
});
const signIn = (u: { id: string }, roles: string[]) => (current = { id: u.id, caps: capabilitiesFor(roles), isAdmin: roles.includes("admin") });
const json = (body: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const OVERRIDE = "admin_override_approve" as const;

const input = (topicId: string, extra: Record<string, unknown> = {}) =>
  lessonInputSchema.parse({
    topicId,
    title: "A lesson",
    hook: "Hook",
    body: Array(180).fill("word").join(" "),
    takeaways: ["a", "b", "c"],
    actionText: "Try it",
    rightsBasis: "original",
    sources: [{ sourceTitle: "WHO", sourceUrl: "https://www.who.int" }],
    ...extra,
  });

async function errStatus(p: Promise<unknown>) {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}
async function submittedBy(author: { id: string }) {
  const t = await makeTopic();
  const l = await createLesson(input(t.id), author.id);
  await applyLessonAction(l.id, "submit", author.id);
  return l;
}
const override = (id: string, actor: { id: string }, comment?: string) => applyLessonAction(id, OVERRIDE, actor.id, undefined, comment, { confirmOverride: true });
const auditFor = (id: string, action: string) => prisma.auditLog.findMany({ where: { entityId: id, action } });

beforeEach(async () => {
  current = null;
  await resetDb();
});

describe("Admin Override Approval: who may use it", () => {
  it("1. lets an admin approve their OWN submitted lesson", async () => {
    const admin = await makeUser({ admin: true });
    const l = await submittedBy(admin);
    // Normal approval is still blocked for the author (four-eyes stays the default)...
    expect((await errStatus(applyLessonAction(l.id, "approve", admin.id))).status).toBe(403);
    // ...the override is the explicit, audited way around it.
    const approved = await override(l.id, admin);
    expect(approved).toMatchObject({ status: "approved", approvedBy: admin.id, reviewedBy: admin.id });
    expect(approved.approvedAt).toBeInstanceOf(Date);
  });

  it("2. lets an admin approve ANOTHER author's lesson", async () => {
    const admin = await makeUser({ admin: true });
    const author = await makeUser({ roles: ["editor"] });
    const l = await submittedBy(author);
    expect(await override(l.id, admin)).toMatchObject({ status: "approved", approvedBy: admin.id });
  });

  it("3. a Reviewer cannot use it (403), even for someone else's lesson", async () => {
    const author = await makeUser({ roles: ["editor"] });
    const reviewer = await makeUser({ roles: ["reviewer"] });
    const l = await submittedBy(author);
    expect((await errStatus(override(l.id, reviewer))).status).toBe(403);
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");
  });

  it("4. an Editor cannot use it, including on their own lesson (403)", async () => {
    const editor = await makeUser({ roles: ["editor"] });
    const l = await submittedBy(editor);
    expect((await errStatus(override(l.id, editor))).status).toBe(403);
  });

  it("5. a Publisher without the Admin role cannot use it, nor any combination of the other roles (403)", async () => {
    const author = await makeUser({ roles: ["editor"] });
    const l = await submittedBy(author);
    for (const roles of [["publisher"], ["reviewer", "publisher"], ["editor", "reviewer", "publisher"]]) {
      const u = await makeUser({ roles });
      expect((await errStatus(override(l.id, u))).status).toBe(403);
    }
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(0);
  });

  it("learners and users with no staff role are refused", async () => {
    const author = await makeUser({ roles: ["editor"] });
    const learner = await makeUser();
    const l = await submittedBy(author);
    expect((await errStatus(override(l.id, learner))).status).toBe(403);
  });

  it("reads the role from the database on every call: a revoked admin is refused immediately", async () => {
    const admin = await makeUser({ admin: true });
    const author = await makeUser({ roles: ["editor"] });
    const l = await submittedBy(author);
    await prisma.role.deleteMany({ where: { userId: admin.id, role: "admin" } });
    expect((await errStatus(override(l.id, admin))).status).toBe(403);
  });

  it("normal approval of your own lesson stays refused for everyone, admin included; only the override gets through", async () => {
    const admin = await makeUser({ admin: true });
    const l = await submittedBy(admin);
    expect((await errStatus(applyLessonAction(l.id, "approve", admin.id))).status).toBe(403);
    expect((await errStatus(applyLessonAction(l.id, "request_changes", admin.id, undefined, "x"))).status).toBe(403);
    expect((await override(l.id, admin)).status).toBe("approved");
  });

  it("no configuration can bypass four-eyes: approval rules read no environment variables", async () => {
    const { readFileSync } = await import("node:fs");
    const envNames = (f: string) => [...readFileSync(f, "utf8").matchAll(/process\.env\.([A-Z0-9_]+)|process\.env\[/g)].map((m) => m[1] ?? "[dynamic]");
    // The rule files read nothing from the environment at all.
    for (const f of ["src/lib/lesson-workflow.ts", "src/lib/auth/permissions.ts", "src/server/editor-access.ts"]) {
      expect(envNames(f), f).toEqual([]);
    }
    // The workflow and role services may only look at DATABASE_URL (to pick case-insensitive search on Postgres).
    for (const f of ["src/server/admin-lessons.ts", "src/server/roles.ts"]) expect([...new Set(envNames(f))], f).toEqual(["DATABASE_URL"]);
  });

  it("the only code path that approves without four-eyes is the admin override action", async () => {
    // Every approval-capable transition into "approved" is either the normal reviewer action (author-blocked) or the override.
    const { allowedActions, nextStatus } = await import("@/lib/lesson-workflow");
    const toApproved = (["draft", "in_review", "changes_requested", "approved", "scheduled", "published", "archived"] as const).flatMap((s) =>
      allowedActions(s).filter((a) => nextStatus(s, a) === "approved" && s !== "scheduled").map((a) => `${s}:${a}`),
    );
    expect(toApproved.sort()).toEqual(["in_review:admin_override_approve", "in_review:approve"]);
  });

  it("pure permission rules: only the admin role gets the action", () => {
    const lesson = { createdBy: "a", submittedBy: "a" };
    for (const roles of [["editor"], ["reviewer"], ["publisher"], ["learner"]]) {
      expect(canPerform(OVERRIDE, "in_review", capabilitiesFor(roles), lesson, "x").ok).toBe(false);
      expect(permittedActions("in_review", capabilitiesFor(roles), lesson, "x")).not.toContain(OVERRIDE);
    }
    expect(canPerform(OVERRIDE, "in_review", capabilitiesFor(["admin"]), lesson, "a").ok).toBe(true); // own lesson
    expect(canPerform(OVERRIDE, "in_review", capabilitiesFor(["admin"]), lesson, "b").ok).toBe(true); // someone else's
  });
});

describe("normal reviewer approval is unchanged and recorded separately", () => {
  it("6. a Reviewer still approves another author's lesson, and it is NOT marked as an override", async () => {
    const author = await makeUser({ roles: ["editor"] });
    const reviewer = await makeUser({ roles: ["reviewer"] });
    const l = await submittedBy(author);
    const a = await applyLessonAction(l.id, "approve", reviewer.id, undefined, "Looks good");
    expect(a).toMatchObject({ status: "approved", approvedBy: reviewer.id });
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(0);
    const [rec] = await auditFor(l.id, "approve");
    expect(rec.actorId).toBe(reviewer.id);
    expect(JSON.parse(rec.details)).toMatchObject({ from: "in_review", to: "approved", approvedByAdminOverride: false });
    expect((await approvedByOverride([l.id])).has(l.id)).toBe(false);
  });

  it("four-eyes still blocks a reviewer approving their own lesson", async () => {
    const both = await makeUser({ roles: ["editor", "reviewer"] });
    const l = await submittedBy(both);
    expect((await errStatus(applyLessonAction(l.id, "approve", both.id))).status).toBe(403);
  });

  it("an admin who is not the author can still use the normal Approve", async () => {
    const admin = await makeUser({ admin: true });
    const author = await makeUser({ roles: ["editor"] });
    const l = await submittedBy(author);
    await applyLessonAction(l.id, "approve", admin.id);
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(0);
    expect(await auditFor(l.id, "approve")).toHaveLength(1);
  });
});

describe("audit record", () => {
  it("7. creates exactly one ADMIN_OVERRIDE_APPROVAL record with every required field", async () => {
    const admin = await makeUser({ admin: true });
    const l = await submittedBy(admin);
    const before = Date.now();
    await override(l.id, admin, "No second reviewer available");
    const recs = await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL");
    expect(recs).toHaveLength(1);
    const r = recs[0];
    expect(r).toMatchObject({ entityType: "lesson", entityId: l.id, actorId: admin.id, action: "ADMIN_OVERRIDE_APPROVAL" });
    expect(r.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(JSON.parse(r.details)).toMatchObject({ from: "in_review", to: "approved", approvedByAdminOverride: true, comment: "No second reviewer available" });
    // No plain "approve" record is created for an override.
    expect(await auditFor(l.id, "approve")).toHaveLength(0);
    // It surfaces in the lesson's history and queue as an override.
    expect((await getAuditTrail(l.id)).find((e) => e.action === "ADMIN_OVERRIDE_APPROVAL")).toMatchObject({ from: "in_review", to: "approved" });
    expect((await approvedByOverride([l.id])).has(l.id)).toBe(true);
    expect((await listApprovalQueue("approved")).items[0]).toMatchObject({ id: l.id, approvedByOverride: true });
  });

  it("a later normal approval (after changes and resubmit) clears the override marker", async () => {
    const admin = await makeUser({ admin: true });
    const reviewer = await makeUser({ roles: ["reviewer"] });
    const l = await submittedBy(admin);
    await override(l.id, admin);
    await applyLessonAction(l.id, "return_to_draft", admin.id);
    await applyLessonAction(l.id, "submit", admin.id);
    await applyLessonAction(l.id, "approve", reviewer.id);
    expect((await approvedByOverride([l.id])).has(l.id)).toBe(false);
  });

  it("the approval and its audit record commit together: concurrent overrides produce exactly one of each", async () => {
    const admin = await makeUser({ admin: true });
    const admin2 = await makeUser({ admin: true });
    const l = await submittedBy(admin);
    const results = await Promise.allSettled([override(l.id, admin), override(l.id, admin2)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(1);
  });

  it("a failed approval leaves no audit record behind", async () => {
    const admin = await makeUser({ admin: true });
    const t = await makeTopic();
    const incomplete = await createLesson(lessonInputSchema.parse({ topicId: t.id, title: "T" }), admin.id);
    await errStatus(override(incomplete.id, admin));
    expect(await prisma.auditLog.count({ where: { entityId: incomplete.id, action: "ADMIN_OVERRIDE_APPROVAL" } })).toBe(0);
  });
});

describe("8. invalid lesson states cannot be approved", () => {
  it.each(["draft", "changes_requested", "approved", "scheduled", "published", "archived"])("rejects an override on a %s lesson with 409", async (status) => {
    const admin = await makeUser({ admin: true });
    const t = await makeTopic();
    const l = await makeLesson(t.id, { status });
    if (status === "approved") await prisma.lesson.update({ where: { id: l.id }, data: { approvedAt: new Date(), approvedBy: admin.id } });
    const e = await errStatus(override(l.id, admin));
    expect(e.status).toBe(409);
    expect(e.code).toBe("invalid_transition");
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(0);
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe(status);
  });

  it("cannot approve twice (no duplicate approval records)", async () => {
    const admin = await makeUser({ admin: true });
    const l = await submittedBy(admin);
    await override(l.id, admin);
    expect((await errStatus(override(l.id, admin))).status).toBe(409);
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(1);
  });

  it("an incomplete lesson can't be approved even by an admin (400), and a missing lesson is 404", async () => {
    const admin = await makeUser({ admin: true });
    const t = await makeTopic();
    const l = await makeLesson(t.id, { status: "in_review", rightsBasis: null });
    expect((await errStatus(override(l.id, admin))).status).toBe(400);
    expect((await errStatus(override("missing", admin))).status).toBe(404);
  });
});

describe("API route", () => {
  async function setup() {
    const admin = await makeUser({ admin: true });
    const l = await submittedBy(admin);
    const { POST } = await import("@/app/api/admin/lessons/[id]/status/route");
    return { admin, l, POST };
  }

  it("9. unauthenticated requests are rejected (401) and nothing changes", async () => {
    const { l, POST } = await setup();
    current = null;
    expect((await POST(json({ action: OVERRIDE, confirmOverride: true }), ctx(l.id))).status).toBe(401);
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");
  });

  it("returns 403 for non-admin staff over HTTP, with a client-supplied admin claim ignored", async () => {
    const { l, POST } = await setup();
    const reviewer = await makeUser({ roles: ["reviewer"] });
    signIn(reviewer, ["reviewer"]);
    expect((await POST(json({ action: OVERRIDE, confirmOverride: true, isAdmin: true, roles: ["admin"] }), ctx(l.id))).status).toBe(403);
    // Even if the (mocked) session wrongly claimed admin, the service re-reads roles from the database.
    current = { id: reviewer.id, caps: capabilitiesFor(["admin"]), isAdmin: true };
    expect((await POST(json({ action: OVERRIDE, confirmOverride: true }), ctx(l.id))).status).toBe(403);
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");
  });

  it("10. refuses the override without explicit confirmation (400), then succeeds with it", async () => {
    const { admin, l, POST } = await setup();
    signIn(admin, ["admin"]);
    for (const body of [{ action: OVERRIDE }, { action: OVERRIDE, confirmOverride: false }]) {
      const res = await POST(json(body), ctx(l.id));
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("confirmation_required");
    }
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(0);

    const ok = await POST(json({ action: OVERRIDE, confirmOverride: true }), ctx(l.id));
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.status).toBe("approved");
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(1);
  });

  it("the normal approve action is unaffected by confirmOverride and never counts as an override", async () => {
    const author = await makeUser({ roles: ["editor"] });
    const reviewer = await makeUser({ roles: ["reviewer"] });
    const l = await submittedBy(author);
    const { POST } = await import("@/app/api/admin/lessons/[id]/status/route");
    signIn(reviewer, ["reviewer"]);
    expect((await POST(json({ action: "approve", confirmOverride: true }), ctx(l.id))).status).toBe(200);
    expect(await auditFor(l.id, "ADMIN_OVERRIDE_APPROVAL")).toHaveLength(0);
  });

  it("the action schema accepts the override action and the confirmation flag", () => {
    expect(lessonActionSchema.parse({ action: OVERRIDE, confirmOverride: true })).toEqual({ action: OVERRIDE, confirmOverride: true });
    expect(lessonActionSchema.safeParse({ action: "admin_override" }).success).toBe(false);
  });
});

describe("10. the UI must confirm before sending", () => {
  it("flags the override (and publish) as needing a confirmation dialog, nothing else", () => {
    expect(needsConfirmation(OVERRIDE)).toBe(true);
    expect(needsConfirmation("publish")).toBe(true);
    expect(needsConfirmation("approve")).toBe(false);
  });

  it("the editor routes every confirm-required action through the dialog and only sends confirmOverride after it", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/components/admin/lesson-editor.tsx", "utf8").replace(/\r\n/g, "\n");
    // runAction opens the dialog and returns before any request when not yet confirmed
    expect(src).toMatch(/if \(needsConfirmation\(action\) && !extra\.confirmed\) \{\s*setConfirmAction\(action\);\s*return;\s*\}/);
    // the override flag is only attached when the dialog confirmed
    expect(src).toContain('action === "admin_override_approve" && extra.confirmed ? { confirmOverride: true } : {}');
    // the dialog shows the exact approved wording and the exact buttons
    expect(src).toContain("{ADMIN_OVERRIDE_WARNING}");
    expect(src).toContain('confirmLabel="Confirm Admin Override"');
    expect(ADMIN_OVERRIDE_WARNING).toBe(
      "You are approving this lesson using Admin Override. This action bypasses the normal four-eyes review rule and will be recorded in the audit log. Do you want to continue?",
    );
  });

  it("only admins are offered the override button in the panel", async () => {
    const { readFileSync } = await import("node:fs");
    const panel = readFileSync("src/components/admin/publishing-panel.tsx", "utf8").replace(/\r\n/g, "\n");
    expect(panel).toContain('const canOverride = can("admin_override_approve");');
    expect(panel).toMatch(/\{canOverride && \(/);
  });
});

describe("no other path bypasses four-eyes", () => {
  it("content endpoints cannot be used to set a status or approval (extra fields are ignored)", async () => {
    const editor = await makeUser({ roles: ["editor"] });
    const t = await makeTopic();
    const { POST: create } = await import("@/app/api/admin/lessons/route");
    const { PATCH } = await import("@/app/api/admin/lessons/[id]/route");
    signIn(editor, ["editor"]);
    const injected = { ...input(t.id), status: "published", approvedAt: new Date().toISOString(), approvedBy: editor.id, reviewedBy: editor.id, publishedAt: new Date().toISOString(), publishedBy: editor.id };
    const created = await (await create(json(injected), undefined)).json();
    const row = await prisma.lesson.findUniqueOrThrow({ where: { id: created.data.id } });
    expect(row).toMatchObject({ status: "draft", approvedAt: null, approvedBy: null, reviewedBy: null, publishedAt: null, publishedBy: null });

    const patched = await PATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ ...injected, title: "Edited" }) }), ctx(row.id));
    expect(patched.status).toBe(200);
    expect(await prisma.lesson.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ title: "Edited", status: "draft", approvedAt: null, approvedBy: null, publishedAt: null });
  });

  it("an approved-looking row without a recorded approver can never be published or scheduled", async () => {
    const admin = await makeUser({ admin: true });
    const t = await makeTopic();
    const forged = await makeLesson(t.id, { status: "approved" });
    expect((await errStatus(applyLessonAction(forged.id, "publish", admin.id))).code).toBe("not_approved");
    expect((await errStatus(applyLessonAction(forged.id, "schedule", admin.id, new Date(Date.now() + 86_400_000).toISOString()))).code).toBe("not_approved");
  });

  it("every transition into 'approved' needs either reviewer rights (author-blocked) or the admin role", async () => {
    const author = await makeUser({ roles: ["editor", "publisher"] });
    const l = await submittedBy(author);
    // an editor+publisher who authored it can neither approve nor override
    expect((await errStatus(applyLessonAction(l.id, "approve", author.id))).status).toBe(403);
    expect((await errStatus(override(l.id, author))).status).toBe(403);
    // return_to_draft / restore / cancel_schedule never land on approved from a non-approved state
    const { nextStatus } = await import("@/lib/lesson-workflow");
    expect(nextStatus("in_review", "return_to_draft")).toBe("draft");
    expect(nextStatus("scheduled", "cancel_schedule")).toBe("approved"); // only reachable from an already approved lesson
  });
});
