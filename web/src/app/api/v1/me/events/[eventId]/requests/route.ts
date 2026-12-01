import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, uuid } from "@/api/request";
import { listMyEventRequests, parseEventRequestQuery } from "@/events/my-events";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";

export const runtime = "nodejs";

/** API-EV-07：本人のイベントの申請履歴。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ eventId: string }>;
}>({
  async GET(request, context, viewer) {
    const { eventId } = parsePathParams(await context.params, { eventId: uuid });
    const query = parseEventRequestQuery(new URL(request.url));
    const { db } = await import("@/db/client");
    // 開催終了の期限同期を、読み取りとは別のトランザクションで先に確定する。
    await withdrawRequestsOfEndedEvents(db, { authorId: viewer.userId, eventId });
    const referenceTime = new Date();
    return db.transaction((tx) => listMyEventRequests(tx, viewer, eventId, query, referenceTime), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
  },
});
