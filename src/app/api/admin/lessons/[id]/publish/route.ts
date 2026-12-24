import { ok, route } from "@/lib/api";
import { requireApiStaff } from "@/lib/auth/session";
import { enforceRateLimit } from "@/lib/rate-limit";
import { applyLessonAction } from "@/server/admin-lessons";
import { verifyLessonLive } from "@/server/lessons";

type Ctx = { params: Promise<{ id: string }> };

/** Publish an approved lesson now. Only publishers; the lesson must already be approved by a reviewer. */
export const POST = route<Ctx>(async (req, { params }) => {
  const admin = await requireApiStaff();
  await enforceRateLimit(req, "admin-write", 60, 60_000, admin.id);
  const { id } = await params;
  const lesson = await applyLessonAction(id, "publish", admin.id);
  return ok({ id: lesson.id, status: lesson.status, publishedAt: lesson.publishedAt, live: await verifyLessonLive(lesson.id) });
});
