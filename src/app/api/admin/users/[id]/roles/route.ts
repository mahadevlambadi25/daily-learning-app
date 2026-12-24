import { ok, parseJson, route } from "@/lib/api";
import { z } from "zod";
import { requireApiAdmin } from "@/lib/auth/session";
import { enforceRateLimit } from "@/lib/rate-limit";
import { setUserRoles } from "@/server/roles";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  /** Exactly the staff roles the user should have; [] means Learner only. */
  roles: z.array(z.string().trim().min(1).max(20)).max(10),
  /** The UI asks the admin to confirm; the server requires it too. */
  confirm: z.boolean().default(false),
});

/** Sets a user's editor/reviewer/publisher roles. Admin only; audited. */
export const PUT = route<Ctx>(async (req, { params }) => {
  const admin = await requireApiAdmin();
  await enforceRateLimit(req, "role-change", 30, 60_000, admin.id);
  const { id } = await params;
  const { roles, confirm } = await parseJson(req, bodySchema);
  return ok(await setUserRoles(admin.id, id, roles, confirm));
});
