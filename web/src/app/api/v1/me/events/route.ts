import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parseMyEventQuery, searchMyEvents } from "@/events/my-events";

export const runtime = "nodejs";

/** API-EV-05：本人のイベント一覧。開催状態の絞り込みと件数を同じ基準時刻・スナップショットで判定する。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute({
  async GET(request, _context, viewer) {
    const query = parseMyEventQuery(new URL(request.url));
    const { db } = await import("@/db/client");
    const referenceTime = new Date();
    return db.transaction((tx) => searchMyEvents(tx, viewer, query, referenceTime), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
  },
});
