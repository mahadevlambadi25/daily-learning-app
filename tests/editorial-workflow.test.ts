import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/api";
import { capabilitiesFor } from "@/lib/auth/permissions";
import { canEditContent, canPerform, permittedActions, publishIssues } from "@/lib/lesson-workflow";
import { lessonInputSchema, type LessonAction } from "@/lib/validation";
import {
  addReviewComment,
  applyLessonAction,
  createLesson,
  getAuditTrail,
  listApprovalQueue,
  updateLesson,
} from "@/server/admin-lessons";
import { getTodayFeed } from "@/server/feed";
import { getLessonForLearner, verifyLessonLive } from "@/server/lessons";
import { makeLesson, makeTopic, makeUser, resetDb } from "./helpers";

// ---- API-level tests: the session is mocked, everything else (routes, service, DB) is real ----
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
    requireApiAdmin: async () => {
      const u = user();
      if (!u.isAdmin) throw new ApiError(403, "forbidden", "Admin access required.");
      return u;
    },
  };
});

async function signInAs(u: { id: string }, roles: string[]) {
  current = { id: u.id, caps: capabilitiesFor(roles), isAdmin: roles.includes("admin") };
}

const json = (body: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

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

async function expectApiError(p: Promise<unknown>, status: number, code?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).status).toBe(status);
  if (code) expect((err as ApiError).code).toBe(code);
}

async function apiErr(p: Promise<unknown>): Promise<ApiError> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}

type Staff = { id: string };
async function setup() {
  const topic = await makeTopic();
  const author = await makeUser({ roles: ["editor"] });
  const reviewer = await makeUser({ roles: ["reviewer"] });
  const publisher = await makeUser({ roles: ["publisher"] });
  const learner = await makeUser({ topicIds: [topic.id] });
  return { topic, author, reviewer, publisher, learner };
}
async function submitted(topicId: string, author: Staff) {
  const l = await createLesson(input(topicId), author.id);
  await applyLessonAction(l.id, "submit", author.id);
  return l;
}

beforeEach(async () => {
  current = null;
  await resetDb();
});

describe("draft creation and editing", () => {
  it("lets authors save incomplete drafts without submitting", async () => {
    const { topic, author } = await setup();
    const l = await createLesson(lessonInputSchema.parse({ topicId: topic.id, title: "Just a title" }), author.id);
    expect(l).toMatchObject({ status: "draft", createdBy: author.id, submittedAt: null });
    const edited = await updateLesson(l.id, input(topic.id, { title: "Edited" }), author.id);
    expect(edited).toMatchObject({ status: "draft", title: "Edited", updatedBy: author.id });
  });

  it("does not let reviewers or publishers create or edit content", async () => {
    const { topic, author, reviewer, publisher } = await setup();
    await expectApiError(createLesson(input(topic.id), reviewer.id), 403);
    await expectApiError(createLesson(input(topic.id), publisher.id), 403);
    const l = await createLesson(input(topic.id), author.id);
    await expectApiError(updateLesson(l.id, input(topic.id), reviewer.id), 403);
    await expectApiError(updateLesson(l.id, input(topic.id), publisher.id), 403);
  });

  it("rejects learners and unknown users outright", async () => {
    const { topic } = await setup();
    const learner = await makeUser();
    await expectApiError(createLesson(input(topic.id), learner.id), 403);
  });
});

describe("submission and validation", () => {
  it("requires topic, title, hook, body, 3 takeaways, action and sources, with per-field messages", () => {
    const empty = publishIssues({ topicId: "", title: "", hook: "", body: "", takeaway1: "", takeaway2: " ", takeaway3: "", actionText: "", rightsBasis: "original", requiresSources: true, sourcesCount: 0 });
    expect(Object.keys(empty.fields).sort()).toEqual(["actionText", "body", "hook", "sources", "takeaways.0", "takeaways.1", "takeaways.2", "title", "topicId"]);
    expect(empty.errors).toEqual(
      expect.arrayContaining(["A primary topic is required.", "Title is required.", "Hook is required.", "Body is required.", "Exactly 3 key takeaways are required.", "A practical action is required.", "Sources are missing. Factual lessons need at least one source."]),
    );
  });

  it("blocks submission of an incomplete lesson with field errors, and moves a complete one to pending review", async () => {
    const { topic, author } = await setup();
    const incomplete = await createLesson(lessonInputSchema.parse({ topicId: topic.id, title: "T" }), author.id);
    const err = await apiErr(applyLessonAction(incomplete.id, "submit", author.id));
    expect(err.status).toBe(400);
    expect(err.fields).toMatchObject({ hook: expect.any(String), body: expect.any(String), actionText: expect.any(String) });

    const l = await createLesson(input(topic.id), author.id);
    const s = await applyLessonAction(l.id, "submit", author.id);
    expect(s).toMatchObject({ status: "in_review", submittedBy: author.id });
  });

  it("locks content while pending review or approved", async () => {
    const { topic, author, reviewer } = await setup();
    const l = await submitted(topic.id, author);
    await expectApiError(updateLesson(l.id, input(topic.id), author.id), 409);
    await applyLessonAction(l.id, "approve", reviewer.id);
    await expectApiError(updateLesson(l.id, input(topic.id), author.id), 409);
  });

  it("only authors can submit", async () => {
    const { topic, author, reviewer } = await setup();
    const l = await createLesson(input(topic.id), author.id);
    await expectApiError(applyLessonAction(l.id, "submit", reviewer.id), 403);
  });
});

describe("review: approve and request changes", () => {
  it("approves and records reviewer identity and timestamps", async () => {
    const { topic, author, reviewer } = await setup();
    const l = await submitted(topic.id, author);
    const a = await applyLessonAction(l.id, "approve", reviewer.id, undefined, "Great work");
    expect(a).toMatchObject({ status: "approved", approvedBy: reviewer.id, reviewedBy: reviewer.id, reviewFeedback: "Great work" });
    expect(a.approvedAt).toBeInstanceOf(Date);
    expect(a.reviewedAt).toBeInstanceOf(Date);
    const trail = await getAuditTrail(l.id);
    const entry = trail.find((e) => e.action === "approve");
    expect(entry).toMatchObject({ from: "in_review", to: "approved", comment: "Great work" });
    expect(entry?.actor).toContain("@test.dev");
  });

  it("requires feedback when requesting changes", async () => {
    const { topic, author, reviewer } = await setup();
    const l = await submitted(topic.id, author);
    const err = await apiErr(applyLessonAction(l.id, "request_changes", reviewer.id));
    expect(err.status).toBe(400);
    expect(err.fields?.comment).toBeTruthy();
    await expectApiError(applyLessonAction(l.id, "request_changes", reviewer.id, undefined, "   "), 400);
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");

    const r = await applyLessonAction(l.id, "request_changes", reviewer.id, undefined, "Cite a source for the sleep claim.");
    expect(r).toMatchObject({ status: "changes_requested", reviewedBy: reviewer.id, reviewFeedback: "Cite a source for the sleep claim.", approvedAt: null });
  });

  it("lets the author edit and resubmit after changes were requested, then get approved", async () => {
    const { topic, author, reviewer, publisher } = await setup();
    const l = await submitted(topic.id, author);
    await applyLessonAction(l.id, "request_changes", reviewer.id, undefined, "Tighten the hook.");
    const edited = await updateLesson(l.id, input(topic.id, { hook: "Tighter hook" }), author.id);
    expect(edited.status).toBe("changes_requested");
    const re = await applyLessonAction(l.id, "submit", author.id);
    expect(re.status).toBe("in_review");
    expect(re.approvedAt).toBeNull();
    await applyLessonAction(l.id, "approve", reviewer.id);
    expect((await applyLessonAction(l.id, "publish", publisher.id)).status).toBe("published");
    const actions = (await getAuditTrail(l.id)).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["submit", "request_changes", "update", "approve", "publish"]));
    expect(actions.filter((a) => a === "submit")).toHaveLength(2);
  });

  it("stores internal comments without changing status", async () => {
    const { topic, author, reviewer, publisher } = await setup();
    const l = await submitted(topic.id, author);
    await addReviewComment(l.id, reviewer.id, "Please double-check the 7-9 hours claim.");
    await addReviewComment(l.id, author.id, "Done, added the WHO link.");
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");
    const comments = (await getAuditTrail(l.id)).filter((e) => e.action === "comment");
    expect(comments.map((c) => c.comment)).toEqual(expect.arrayContaining(["Please double-check the 7-9 hours claim.", "Done, added the WHO link."]));
    await expectApiError(addReviewComment(l.id, publisher.id, "hello"), 403);
    await expectApiError(addReviewComment(l.id, reviewer.id, "   "), 400);
  });
});

describe("separation of duties", () => {
  it("prevents the author from approving or rejecting their own lesson", async () => {
    const { topic } = await setup();
    const both = await makeUser({ roles: ["editor", "reviewer"] });
    const l = await submitted(topic.id, both);
    await expectApiError(applyLessonAction(l.id, "approve", both.id), 403, "forbidden");
    await expectApiError(applyLessonAction(l.id, "request_changes", both.id, undefined, "x"), 403, "forbidden");
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");
  });

  it("applies to admins too: normal approve and request-changes on their own lesson are refused", async () => {
    const { topic } = await setup();
    const admin = await makeUser({ admin: true });
    const l = await submitted(topic.id, admin);
    await expectApiError(applyLessonAction(l.id, "approve", admin.id), 403);
    await expectApiError(applyLessonAction(l.id, "request_changes", admin.id, undefined, "x"), 403);
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("in_review");
  });

  it("lets a different admin approve", async () => {
    const { topic } = await setup();
    const a1 = await makeUser({ admin: true });
    const a2 = await makeUser({ admin: true });
    const l = await submitted(topic.id, a1);
    expect((await applyLessonAction(l.id, "approve", a2.id)).status).toBe("approved");
  });

  it("blocks editors and publishers from approving", async () => {
    const { topic, author, publisher } = await setup();
    const other = await makeUser({ roles: ["editor"] });
    const l = await submitted(topic.id, author);
    await expectApiError(applyLessonAction(l.id, "approve", other.id), 403);
    await expectApiError(applyLessonAction(l.id, "approve", publisher.id), 403);
    await expectApiError(applyLessonAction(l.id, "request_changes", publisher.id, undefined, "no"), 403);
  });
});

describe("publishing", () => {
  it("refuses to publish or schedule anything that is not approved", async () => {
    const { topic, author, reviewer, publisher } = await setup();
    const draft = await createLesson(input(topic.id), author.id);
    await expectApiError(applyLessonAction(draft.id, "publish", publisher.id), 409, "invalid_transition");
    const pending = await submitted(topic.id, author);
    await expectApiError(applyLessonAction(pending.id, "publish", publisher.id), 409, "invalid_transition");
    await expectApiError(applyLessonAction(pending.id, "schedule", publisher.id, new Date(Date.now() + 86_400_000).toISOString()), 409);
    await applyLessonAction(pending.id, "request_changes", reviewer.id, undefined, "fix");
    await expectApiError(applyLessonAction(pending.id, "publish", publisher.id), 409);
    expect(await prisma.lesson.count({ where: { status: "published" } })).toBe(0);
  });

  it("refuses to publish an 'approved' lesson that has no recorded approval", async () => {
    const { topic, publisher } = await setup();
    const forged = await makeLesson(topic.id, { status: "approved" });
    await expectApiError(applyLessonAction(forged.id, "publish", publisher.id), 409, "not_approved");
  });

  it("only publishers (or admins) may publish, and approved lessons stay hidden from learners until then", async () => {
    const { topic, author, reviewer, publisher, learner } = await setup();
    const l = await submitted(topic.id, author);
    await applyLessonAction(l.id, "approve", reviewer.id);
    await expectApiError(applyLessonAction(l.id, "publish", author.id), 403);
    await expectApiError(applyLessonAction(l.id, "publish", reviewer.id), 403);
    expect(await getTodayFeed(learner.id, "Asia/Kolkata", new Date())).toEqual(expect.objectContaining({ items: [] }));
    const p = await applyLessonAction(l.id, "publish", publisher.id);
    expect(p).toMatchObject({ status: "published", publishedBy: publisher.id });
    expect(p.publishedAt).toBeInstanceOf(Date);
    expect(p.approvedBy).toBe(reviewer.id);
  });

  it("schedules approved lessons and unpublishing requires re-approval", async () => {
    const { topic, author, reviewer, publisher } = await setup();
    const l = await submitted(topic.id, author);
    await applyLessonAction(l.id, "approve", reviewer.id);
    const when = new Date(Date.now() + 86_400_000).toISOString();
    expect((await applyLessonAction(l.id, "schedule", publisher.id, when)).status).toBe("scheduled");
    await applyLessonAction(l.id, "cancel_schedule", publisher.id);
    await applyLessonAction(l.id, "publish", publisher.id);
    const back = await applyLessonAction(l.id, "unpublish", publisher.id);
    expect(back).toMatchObject({ status: "draft", approvedAt: null, approvedBy: null });
    await expectApiError(applyLessonAction(l.id, "publish", publisher.id), 409);
  });

  it("does not let non-publishers archive a published lesson", async () => {
    const { topic, author } = await setup();
    const published = await makeLesson(topic.id);
    await expectApiError(applyLessonAction(published.id, "archive", author.id), 403);
  });

  it("keeps existing published lessons untouched", async () => {
    const { topic, learner } = await setup();
    const existing = await makeLesson(topic.id, { publishedAt: new Date("2026-01-01") });
    const feed = await getTodayFeed(learner.id, "Asia/Kolkata", new Date("2026-06-01"));
    expect(JSON.stringify(feed)).toContain(existing.id);
  });
});

describe("approval queue", () => {
  it("lists pending lessons oldest-first with author, topic and submission date, and counts per tab", async () => {
    const { topic, author, reviewer } = await setup();
    const first = await submitted(topic.id, author);
    await new Promise((r) => setTimeout(r, 15));
    const second = await submitted(topic.id, author);
    const draft = await createLesson(input(topic.id), author.id);
    void draft;

    const q = await listApprovalQueue("pending");
    expect(q.items.map((i) => i.id)).toEqual([first.id, second.id]);
    expect(q.items[0]).toMatchObject({ title: "A lesson", topic: topic.name, status: "in_review" });
    expect(q.items[0].author).toContain("@test.dev");
    expect(q.items[0].submittedAt).toBeTruthy();
    expect(q.counts).toEqual({ pending: 2, changes: 0, approved: 0, published: 0 });

    await applyLessonAction(first.id, "approve", reviewer.id);
    await applyLessonAction(second.id, "request_changes", reviewer.id, undefined, "Needs a source");
    const after = await listApprovalQueue("pending");
    expect(after.items).toHaveLength(0);
    expect(after.counts).toEqual({ pending: 0, changes: 1, approved: 1, published: 0 });
    expect((await listApprovalQueue("changes")).items[0]).toMatchObject({ id: second.id, feedback: "Needs a source", reviewer: expect.stringContaining("@test.dev") });
    expect((await listApprovalQueue("approved")).items[0].id).toBe(first.id);
  });

  it("shows legacy in-review lessons that have no submission date", async () => {
    const { topic } = await setup();
    await makeLesson(topic.id, { status: "in_review" });
    const q = await listApprovalQueue("pending");
    expect(q.items).toHaveLength(1);
    expect(q.items[0].submittedAt).toBeTruthy();
  });
});

describe("publishing is verified against the learner view", () => {
  it("is not live until published, then learners can open it and it is listed in the Published tab", async () => {
    const { topic, author, reviewer, publisher, learner } = await setup();
    const l = await submitted(topic.id, author);
    expect(await verifyLessonLive(l.id)).toEqual({ live: false });
    await applyLessonAction(l.id, "approve", reviewer.id);
    expect(await verifyLessonLive(l.id)).toEqual({ live: false });
    expect(await getLessonForLearner(l.id, learner.id)).toBeNull();
    const published = await applyLessonAction(l.id, "publish", publisher.id);
    const live = await verifyLessonLive(l.id);
    expect(live).toMatchObject({ live: true, lessonPath: `/lessons/${l.id}`, topicName: topic.name });
    expect(await getLessonForLearner(l.id, learner.id)).toMatchObject({ id: l.id });
    const tab = await listApprovalQueue("published");
    expect(tab.items[0]).toMatchObject({ id: l.id, publishedAt: published.publishedAt?.toISOString() });
    expect(tab.counts.published).toBe(1);
  });

  it("reports not live when the topic is inactive", async () => {
    const { topic, author, reviewer, publisher } = await setup();
    const l = await submitted(topic.id, author);
    await applyLessonAction(l.id, "approve", reviewer.id);
    await applyLessonAction(l.id, "publish", publisher.id);
    await prisma.topic.update({ where: { id: topic.id }, data: { isActive: false } });
    expect(await verifyLessonLive(l.id)).toEqual({ live: false });
  });

  it("returns the verification from the status API when publishing", async () => {
    const { topic, author, reviewer, publisher } = await setup();
    const l = await submitted(topic.id, author);
    await applyLessonAction(l.id, "approve", reviewer.id);
    const { POST: status } = await import("@/app/api/admin/lessons/[id]/status/route");
    await signInAs(publisher, ["publisher"]);
    const body = await (await status(json({ action: "publish" }), ctx(l.id))).json();
    expect(body.data).toMatchObject({ status: "published", live: { live: true, lessonPath: `/lessons/${l.id}` } });
    expect(body.data.publishedAt).toBeTruthy();
  });
});

describe("role-based permissions (pure rules used by the UI)", () => {
  const lesson = { createdBy: "author", submittedBy: "author" };
  const caps = (...roles: string[]) => capabilitiesFor(roles);

  it("offers each role only the actions it may take", () => {
    const names = (status: string, roles: string[], uid: string) => permittedActions(status, caps(...roles), lesson, uid).sort();
    expect(names("draft", ["editor"], "author")).toEqual(["archive", "submit"]);
    expect(names("draft", ["reviewer"], "r")).toEqual([]);
    expect(names("in_review", ["reviewer"], "r")).toEqual(["approve", "request_changes", "return_to_draft"]);
    expect(names("in_review", ["editor"], "author")).toEqual(["return_to_draft"]);
    expect(names("in_review", ["admin"], "author")).toEqual(["admin_override_approve", "return_to_draft"]); // own lesson: normal approval blocked, override allowed
    expect(names("in_review", ["admin"], "someone-else")).toEqual(["admin_override_approve", "approve", "request_changes", "return_to_draft"]);
    expect(names("approved", ["reviewer"], "r")).toEqual(["return_to_draft"]);
    expect(names("approved", ["publisher"], "p")).toEqual(["publish", "return_to_draft", "schedule"]);
    expect(names("published", ["editor"], "author")).toEqual([]);
    expect(names("published", ["publisher"], "p")).toEqual(["archive", "unpublish"]);
  });

  it("decides who can edit content", () => {
    expect(canEditContent(caps("editor"), "draft")).toBe(true);
    expect(canEditContent(caps("editor"), "changes_requested")).toBe(true);
    expect(canEditContent(caps("editor"), "in_review")).toBe(false);
    expect(canEditContent(caps("editor"), "approved")).toBe(false);
    expect(canEditContent(caps("editor"), "published")).toBe(false);
    expect(canEditContent(caps("publisher"), "published")).toBe(true);
    expect(canEditContent(caps("reviewer"), "draft")).toBe(false);
    expect(canEditContent(caps("admin"), "draft")).toBe(true);
  });

  it("explains why an action is refused", () => {
    expect(canPerform("approve", "in_review", caps("reviewer"), lesson, "author").reason).toMatch(/created or submitted/);
    expect(canPerform("publish", "approved", caps("editor"), lesson, "x").reason).toMatch(/publishers/);
    expect(canPerform("publish", "draft", caps("admin"), lesson, "x").reason).toMatch(/Not available/);
  });

  it("never grants staff rights to learners", () => {
    expect(capabilitiesFor(["learner"])).toEqual({ isStaff: false, isAdmin: false, canAuthor: false, canReview: false, canPublish: false });
    const all: LessonAction[] = ["submit", "approve", "admin_override_approve", "request_changes", "publish", "schedule", "return_to_draft", "reschedule", "cancel_schedule", "unpublish", "archive", "restore"];
    for (const status of ["draft", "in_review", "changes_requested", "approved", "scheduled", "published", "archived"]) {
      expect(permittedActions(status, capabilitiesFor(["learner"]), lesson, "l")).toEqual([]);
    }
    expect(all.length).toBe(12);
  });
});

describe("API routes enforce permissions on the server", () => {
  async function ids() {
    const s = await setup();
    return { ...s, roles: { author: ["editor"], reviewer: ["reviewer"], publisher: ["publisher"] } };
  }

  it("rejects unauthenticated and learner requests", async () => {
    const { topic, author } = await ids();
    const lesson = await submitted(topic.id, author);
    const { POST: status } = await import("@/app/api/admin/lessons/[id]/status/route");
    current = null;
    expect((await status(json({ action: "approve" }), ctx(lesson.id))).status).toBe(401);
    const learner = await makeUser();
    await signInAs(learner, ["learner"]);
    expect((await status(json({ action: "approve" }), ctx(lesson.id))).status).toBe(403);
    const { GET: queue } = await import("@/app/api/admin/lessons/queue/route");
    expect((await queue(new Request("http://localhost/api/admin/lessons/queue"), undefined)).status).toBe(403);
  });

  it("blocks approve, publish and edit by the wrong role over HTTP", async () => {
    const { topic, author, reviewer, publisher, roles } = await ids();
    const lesson = await submitted(topic.id, author);
    const { POST: status } = await import("@/app/api/admin/lessons/[id]/status/route");
    const { POST: publish } = await import("@/app/api/admin/lessons/[id]/publish/route");
    const { PATCH } = await import("@/app/api/admin/lessons/[id]/route");
    const { POST: create } = await import("@/app/api/admin/lessons/route");

    await signInAs(author, roles.author);
    expect((await status(json({ action: "approve" }), ctx(lesson.id))).status).toBe(403);
    expect((await publish(json({}), ctx(lesson.id))).status).toBe(409); // not approved yet

    await signInAs(publisher, roles.publisher);
    expect((await status(json({ action: "approve" }), ctx(lesson.id))).status).toBe(403);
    expect((await create(json(input(topic.id)), undefined)).status).toBe(403);

    await signInAs(reviewer, roles.reviewer);
    expect((await PATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(input(topic.id)) }), ctx(lesson.id))).status).toBe(403);
    expect((await publish(json({}), ctx(lesson.id))).status).toBe(409);
    expect((await status(json({ action: "request_changes" }), ctx(lesson.id))).status).toBe(400); // comment required
    const approved = await status(json({ action: "approve", comment: "ok" }), ctx(lesson.id));
    expect(approved.status).toBe(200);
    expect((await approved.json()).data.status).toBe("approved");
    expect((await publish(json({}), ctx(lesson.id))).status).toBe(403); // reviewer is not a publisher

    await signInAs(publisher, roles.publisher);
    const published = await publish(json({}), ctx(lesson.id));
    expect(published.status).toBe(200);
    expect((await published.json()).data.status).toBe("published");
  });

  it("serves the queue and comments to staff, and validates comment input", async () => {
    const { topic, author, reviewer, roles } = await ids();
    const lesson = await submitted(topic.id, author);
    const { GET: queue } = await import("@/app/api/admin/lessons/queue/route");
    const { POST: comment, GET: history } = await import("@/app/api/admin/lessons/[id]/comments/route");

    await signInAs(reviewer, roles.reviewer);
    const q = await (await queue(new Request("http://localhost/api/admin/lessons/queue?tab=pending"), undefined)).json();
    expect(q.data).toHaveLength(1);
    expect(q.meta.counts.pending).toBe(1);
    expect((await comment(json({ comment: "" }), ctx(lesson.id))).status).toBe(400);
    expect((await comment(json({ comment: "Check section 2" }), ctx(lesson.id))).status).toBe(201);
    const h = await (await history(new Request("http://localhost/x"), ctx(lesson.id))).json();
    expect(h.data.some((e: { action: string; comment: string }) => e.action === "comment" && e.comment === "Check section 2")).toBe(true);
  });

  it("only authors may generate AI drafts", async () => {
    const { reviewer, roles } = await ids();
    await signInAs(reviewer, roles.reviewer);
    const { POST } = await import("@/app/api/admin/lessons/generate/route");
    const res = await POST(json({ topicId: "x", objective: "y", sourceNotes: "" }), undefined);
    expect(res.status).toBe(403);
    expect(await prisma.lesson.count()).toBe(0);
  });
});

describe("approval queue helpers", () => {
  it("knows whether anyone else can review", async () => {
    const { hasOtherReviewer } = await import("@/server/admin-lessons");
    const solo = await makeUser({ admin: true });
    expect(await hasOtherReviewer(solo.id)).toBe(false);
    await makeUser({ roles: ["editor"] });
    expect(await hasOtherReviewer(solo.id)).toBe(false);
    await makeUser({ roles: ["reviewer"] });
    expect(await hasOtherReviewer(solo.id)).toBe(true);
  });

  it("flags published lessons as live only when learners can open them", async () => {
    const { topic, author, reviewer, publisher } = await setup();
    const l = await submitted(topic.id, author);
    await applyLessonAction(l.id, "approve", reviewer.id);
    await applyLessonAction(l.id, "publish", publisher.id);
    expect((await listApprovalQueue("published")).items[0].isLive).toBe(true);
    await prisma.topic.update({ where: { id: topic.id }, data: { isActive: false } });
    expect((await listApprovalQueue("published")).items[0].isLive).toBe(false);
  });
});
