import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, uuid } from "@/api/request";
import { loadComment } from "@/channels/reads";

export const runtime = "nodejs";

/** API-CH-08：コメントの取得（CH-02）。通知・通報案件から示すコメント。親のチャンネルの中身を取得できること。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ commentId: string }>;
}>({
  async GET(request, context, viewer) {
    const { commentId } = parsePathParams(await context.params, { commentId: uuid });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    return { data: await db.transaction((reader) => loadComment(reader, viewer, commentId),
      { isolationLevel: "repeatable read", accessMode: "read only" }) };
  },
});
