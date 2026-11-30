import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, readJson, uuid } from "@/api/request";
import { reviseEventInput } from "@/events/event-input";
import { reviseEvent } from "@/events/mutations";

export const runtime = "nodejs";

/** API-EV-04：本人による公開済みイベントの編集。学校職員は即時反映、在校生・卒業生は編集申請。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ eventId: string }>;
}>({
  async POST(request, context, viewer, mutation) {
    const { eventId } = parsePathParams(await context.params, { eventId: uuid });
    const body = await readJson(request, reviseEventInput);
    const { db } = await import("@/db/client");
    return reviseEvent(db, viewer, eventId, body, mutation);
  },
});
