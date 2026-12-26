import { ok, parseJson, route } from "@/lib/api";
import { lessonActionSchema } from "@/lib/validation";
import { requireApiStaff } from "@/lib/auth/session";
import { enforceRateLimit } from "@/lib/rate-limit";
import { applyLessonAction } from "@/server/admin-lessons";
import { verifyLessonLive } from "@/server/lessons";

type Ctx = { params: Promise<{ id: string }> };

/** Any editorial transition: submit, approve, request changes, publish, unpublish, archive, ... Permissions are enforced in the service. */
export const POST = route<Ctx>(async (req, { params }) => {
  const admin = await requireApiStaff();
  await enforceRateLimit(req, "admin-write", 60, 60_000, admin.id);
  const { id } = await params;
  const { action, scheduledAt, comment, confirmOverride } = await parseJson(req, lessonActionSchema);
  const lesson = await applyLessonAction(id, action, admin.id, scheduledAt, comment, { confirmOverride });
  // After publishing, confirm with the learners' own rules that the lesson is really reachable.
  const live = action === "publish" ? await verifyLessonLive(lesson.id) : undefined;
  return ok({ live, id: lesson.id, status: lesson.status, approvedAt: lesson.approvedAt, reviewedAt: lesson.reviewedAt, publishedAt: lesson.publishedAt, scheduledAt: lesson.scheduledAt });
});
