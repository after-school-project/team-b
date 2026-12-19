import { defineAdminApiRoute } from "@/api/admin-route";
import { parsePathParams, parseQuery, readJson, uuid } from "@/api/request";
import { changeChannelVisibility } from "@/channels/mutations";
import { qaVisibilitySchema } from "@/qa/admin-mutations";

export const runtime = "nodejs";

/** API-ACH-02：管理者による強制非表示・復元（CH-02／AD-09）。VisibilityChange は Q&A と同じ形。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute<{
  params: Promise<{ commentId: string }>;
}>("any", {
  async POST(request, context, viewer, mutation) {
    const { commentId } = parsePathParams(await context.params, { commentId: uuid });
    parseQuery(new URL(request.url), {});
    const input = await readJson(request, qaVisibilitySchema);
    const { db } = await import("@/db/client");
    return changeChannelVisibility(db, viewer.userId, { type: "channel_comment", id: commentId }, input, mutation);
  },
});
