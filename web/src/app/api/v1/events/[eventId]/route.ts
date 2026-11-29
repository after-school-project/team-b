import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, uuid } from "@/api/request";
import { loadPublicEvent } from "@/events/event-detail";

export const runtime = "nodejs";

/** API-EV-03：公開中（予定・終了・中止）のイベント詳細。未公開・強制非表示は404。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ eventId: string }>;
}>({
  async GET(request, context) {
    const { eventId } = parsePathParams(await context.params, { eventId: uuid });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    return { data: await loadPublicEvent(db, eventId, new Date()) };
  },
});
