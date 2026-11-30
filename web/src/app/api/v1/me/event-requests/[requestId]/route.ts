import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, parseQuery, uuid } from "@/api/request";
import { loadMyEventRequest } from "@/events/my-events";

export const runtime = "nodejs";

/** API-EV-08：本人のイベント申請の本文・審査結果。他人・存在しないIDは404。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ requestId: string }>;
}>({
  async GET(request, context, viewer) {
    const { requestId } = parsePathParams(await context.params, { requestId: uuid });
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    return { data: await loadMyEventRequest(db, viewer, requestId, new Date()) };
  },
});
