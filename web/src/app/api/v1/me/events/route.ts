import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parseMyEventQuery, searchMyEvents } from "@/events/my-events";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";

export const runtime = "nodejs";

/** API-EV-05：本人のイベント一覧。開催状態の絞り込みと件数を同じ基準時刻・スナップショットで判定する。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute({
  async GET(request, _context, viewer) {
    const query = parseMyEventQuery(new URL(request.url));
    const { db } = await import("@/db/client");
    // 開催終了の期限同期を、読み取りとは別のトランザクションで先に確定する。
    await withdrawRequestsOfEndedEvents(db, { authorId: viewer.userId });
    const referenceTime = new Date();
    return db.transaction((tx) => searchMyEvents(tx, viewer, query, referenceTime), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
  },
});
