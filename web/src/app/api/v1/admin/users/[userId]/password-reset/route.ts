import { passwordResetSchema } from "@/admin/account-input";
import { resetPassword } from "@/admin/account-issuance";
import { defineAdminApiRoute } from "@/api/admin-route";
import { parsePathParams, readJson, userId as userIdSchema } from "@/api/request";

export const runtime = "nodejs";

/** API-US-08：利用者1人の設定用リンクの再発行（AD-11）。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute<{
  params: Promise<{ userId: string }>;
}>("school", {
  async POST(request, context, viewer, input) {
    const { userId } = parsePathParams(await context.params, { userId: userIdSchema });
    const body = await readJson(request, passwordResetSchema);
    const { db } = await import("@/db/client");
    return resetPassword(db, { actorId: viewer.userId, userId, request: input, body });
  },
});
