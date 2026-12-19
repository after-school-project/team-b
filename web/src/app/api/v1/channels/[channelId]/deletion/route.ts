import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, readJson, uuid } from "@/api/request";
import { channelDeletionSchema } from "@/channels/input";
import { deleteChannel } from "@/channels/mutations";

export const runtime = "nodejs";

/** API-CH-04：チャンネルの本人削除（CH-02）。作成者本人・既定以外。プロフィール非表示中も可。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ channelId: string }>;
}>({
  async POST(request, context, viewer, input) {
    const { channelId } = parsePathParams(await context.params, { channelId: uuid });
    parseQuery(new URL(request.url), {});
    const body = await readJson(request, channelDeletionSchema);
    const { db } = await import("@/db/client");
    return deleteChannel(db, viewer.userId, input, channelId, body);
  },
});
