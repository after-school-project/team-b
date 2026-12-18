import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, readJson, uuid } from "@/api/request";
import { channelDeletionSchema } from "@/channels/input";
import { deleteComment } from "@/channels/mutations";

export const runtime = "nodejs";

/** API-CH-07：コメントの本人削除（CH-02）。親が非表示の間は、書き手がその作成者本人の場合に限る。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ commentId: string }>;
}>({
  async POST(request, context, viewer, input) {
    const { commentId } = parsePathParams(await context.params, { commentId: uuid });
    parseQuery(new URL(request.url), {});
    const body = await readJson(request, channelDeletionSchema);
    const { db } = await import("@/db/client");
    return deleteComment(db, viewer.userId, input, commentId, body);
  },
});
