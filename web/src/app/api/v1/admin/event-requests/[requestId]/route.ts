import { defineAdminApiRoute } from "@/api/admin-route";
import { parsePathParams, parseQuery, uuid } from "@/api/request";
import { readAdmin } from "@/auth/admin";
import { loadAdminEventRequest } from "@/events/admin";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";

export const runtime = "nodejs";

/** API-AE-02：イベント申請の詳細。取り下げ済みも履歴として閲覧専用で返す。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute<{
  params: Promise<{ requestId: string }>;
}>("any", {
  async GET(request, context, viewer) {
    const { requestId } = parsePathParams(await context.params, { requestId: uuid });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    // 開催終了の期限同期を、読み取りとは別のトランザクションで先に確定する。
    await withdrawRequestsOfEndedEvents(db, { requestId });
    const referenceTime = new Date();
    return { data: await readAdmin(db, viewer.userId,
      (tx, current) => loadAdminEventRequest(tx, current, requestId, referenceTime)) };
  },
});
