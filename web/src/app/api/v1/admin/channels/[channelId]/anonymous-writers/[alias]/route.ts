import { defineAdminApiRoute } from "@/api/admin-route";
import { parsePathParams, parseQuery, uuid } from "@/api/request";
import { anonymousAliasParam, revealAnonymousWriter } from "@/channels/reads";
import { readAdmin } from "@/auth/admin";

export const runtime = "nodejs";

/** API-ACH-03：匿名の書き手の確認（CH-02）。学校管理者のみ。監査ログ・通知・履歴を作らない（OP-11）。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute<{
  params: Promise<{ channelId: string; alias: string }>;
}>("school", {
  async GET(request, context, viewer) {
    const { channelId, alias } = parsePathParams(await context.params, { channelId: uuid, alias: anonymousAliasParam });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    return { data: await readAdmin(db, viewer.userId, (reader) => revealAnonymousWriter(reader, channelId, alias), "school") };
  },
});
