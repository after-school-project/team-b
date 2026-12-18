import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, uuid } from "@/api/request";
import { loadChannel } from "@/channels/reads";

export const runtime = "nodejs";

/** API-CH-03：チャンネルの取得（CH-02）。中身を返せない非表示・削除済みは状態案内だけを返す。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ channelId: string }>;
}>({
  async GET(request, context, viewer) {
    const { channelId } = parsePathParams(await context.params, { channelId: uuid });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    return { data: await loadChannel(db, viewer, channelId) };
  },
});
