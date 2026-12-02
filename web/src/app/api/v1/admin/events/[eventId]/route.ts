import { defineAdminApiRoute } from "@/api/admin-route";
import { parsePathParams, parseQuery, uuid } from "@/api/request";
import { readAdmin } from "@/auth/admin";
import { loadAdminEvent } from "@/events/admin";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";

export const runtime = "nodejs";

/** API-AE-05：イベントの公開管理詳細。職員主催の強制非表示は学校管理者のみ取得できる。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute<{
  params: Promise<{ eventId: string }>;
}>("any", {
  async GET(request, context, viewer) {
    const { eventId } = parsePathParams(await context.params, { eventId: uuid });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    // 開催終了の期限同期を、読み取りとは別のトランザクションで先に確定する。
    await withdrawRequestsOfEndedEvents(db, { eventId });
    const referenceTime = new Date();
    return { data: await readAdmin(db, viewer.userId,
      (tx, current) => loadAdminEvent(tx, current, eventId, referenceTime)) };
  },
});
