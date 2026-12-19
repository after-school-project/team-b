import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, readJson, uuid } from "@/api/request";
import { channelCommentCreateSchema } from "@/channels/input";
import { createComment } from "@/channels/mutations";
import { listComments, parseCommentListQuery } from "@/channels/reads";

export const runtime = "nodejs";

/**
 * API-CH-05：コメント一覧（CH-02）。親のチャンネルの中身を取得できること。削除・非表示のコメントも跡として含める。
 * API-CH-06：コメントの書き込み。プロフィール公開中の全所属の利用者が、公開中のチャンネルに書き込める。
 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ channelId: string }>;
}>({
  async GET(request, context, viewer) {
    const { channelId } = parsePathParams(await context.params, { channelId: uuid });
    const query = parseCommentListQuery(new URL(request.url));
    const { db } = await import("@/db/client");
    return listComments(db, viewer, channelId, query);
  },
  async POST(request, context, viewer, input) {
    const { channelId } = parsePathParams(await context.params, { channelId: uuid });
    parseQuery(new URL(request.url), {});
    const body = await readJson(request, channelCommentCreateSchema);
    const { db } = await import("@/db/client");
    return createComment(db, viewer.userId, input, channelId, body);
  },
});
