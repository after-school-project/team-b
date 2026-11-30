import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { readJson } from "@/api/request";
import { createEventInput } from "@/events/event-input";
import { listEvents, parseEventQuery } from "@/events/event-list";
import { createEvent } from "@/events/mutations";

export const runtime = "nodejs";

/** API-EV-01：利用資格のあるメンバー向けの公開イベント一覧。API-EV-02：イベントの新規作成。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute({
  async GET(request, _context, viewer) {
    const query = parseEventQuery(new URL(request.url));
    const { db } = await import("@/db/client");
    const referenceTime = new Date();
    return db.transaction((tx) => listEvents(tx, viewer, query, referenceTime), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
  },
  async POST(request, _context, viewer, mutation) {
    const body = await readJson(request, createEventInput);
    const { db } = await import("@/db/client");
    return createEvent(db, viewer, body, mutation);
  },
});
