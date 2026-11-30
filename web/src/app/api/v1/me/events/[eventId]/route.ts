import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, uuid } from "@/api/request";
import { loadMyEvent } from "@/events/my-events";

export const runtime = "nodejs";

/** API-EV-06：本人のイベント（強制非表示中を含む）。他人・存在しないIDは404。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ eventId: string }>;
}>({
  async GET(request, context, viewer) {
    const { eventId } = parsePathParams(await context.params, { eventId: uuid });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    return { data: await loadMyEvent(db, viewer, eventId, new Date()) };
  },
});
