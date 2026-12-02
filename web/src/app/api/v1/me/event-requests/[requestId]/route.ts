import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, readJson, uuid } from "@/api/request";
import { eventRequestContentInput } from "@/events/event-input";
import { loadMyEventRequest } from "@/events/my-events";
import { modifyEventRequest } from "@/events/mutations";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";

export const runtime = "nodejs";

/**
 * API-EV-08：本人のイベント申請の本文・審査結果。他人・存在しないIDは404。
 * API-EV-09：本人の pending 申請の申請中修正。初回受付日時を維持する。
 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ requestId: string }>;
}>({
  async GET(request, context, viewer) {
    const { requestId } = parsePathParams(await context.params, { requestId: uuid });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    // 開催終了の期限同期を、読み取りとは別のトランザクションで先に確定する。
    await withdrawRequestsOfEndedEvents(db, { authorId: viewer.userId, requestId });
    const referenceTime = new Date();
    // 申請と本体の状態（操作可否の判定に使う）を同じスナップショットで読む。
    const data = await db.transaction((tx) => loadMyEventRequest(tx, viewer, requestId, referenceTime), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
    return { data };
  },
  async PATCH(request, context, viewer, mutation) {
    const { requestId } = parsePathParams(await context.params, { requestId: uuid });
    const body = await readJson(request, eventRequestContentInput);
    const { db } = await import("@/db/client");
    return modifyEventRequest(db, viewer, requestId, body, mutation);
  },
});
