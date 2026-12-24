import { ok, parseJson, route } from "@/lib/api";
import { reviewCommentSchema } from "@/lib/validation";
import { requireApiStaff } from "@/lib/auth/session";
import { enforceRateLimit } from "@/lib/rate-limit";
import { addReviewComment, getAuditTrail } from "@/server/admin-lessons";

type Ctx = { params: Promise<{ id: string }> };

/** Internal review history for a lesson (status changes, decisions, comments). Never shown to learners. */
export const GET = route<Ctx>(async (_req, { params }) => {
  await requireApiStaff();
  const { id } = await params;
  return ok(await getAuditTrail(id));
});

/** Adds an internal review comment without changing the lesson's status. Authors and reviewers only. */
export const POST = route<Ctx>(async (req, { params }) => {
  const admin = await requireApiStaff();
  await enforceRateLimit(req, "admin-write", 60, 60_000, admin.id);
  const { id } = await params;
  const { comment } = await parseJson(req, reviewCommentSchema);
  await addReviewComment(id, admin.id, comment);
  return ok({ id }, { status: 201 });
});
