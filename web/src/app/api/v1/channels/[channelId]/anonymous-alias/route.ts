import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, readJson, uuid } from "@/api/request";
import { aliasReservationSchema } from "@/channels/input";
import { reserveAlias } from "@/channels/mutations";

export const runtime = "nodejs";

/** API-CH-09：匿名の記号の確保（CH-02）。初回・確保済みとも 200。学校管理者は不可。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ channelId: string }>;
}>({
  async POST(request, context, viewer, input) {
    const { channelId } = parsePathParams(await context.params, { channelId: uuid });
    parseQuery(new URL(request.url), {});
    const body = await readJson(request, aliasReservationSchema);
    const { db } = await import("@/db/client");
    return reserveAlias(db, viewer.userId, input, channelId, body);
  },
});
