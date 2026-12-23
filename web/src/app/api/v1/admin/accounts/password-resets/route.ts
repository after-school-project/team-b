import { passwordResetBatchSchema } from "@/admin/account-input";
import { resetPasswordBatch } from "@/admin/account-issuance";
import { defineAdminApiRoute } from "@/api/admin-route";
import { readJson } from "@/api/request";

export const runtime = "nodejs";

/** API-US-09：設定用リンクの一括再発行（AD-12）。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute("school", {
  async POST(request, _context, viewer, input) {
    const body = await readJson(request, passwordResetBatchSchema);
    const { db } = await import("@/db/client");
    return resetPasswordBatch(db, { actorId: viewer.userId, request: input, body });
  },
});
