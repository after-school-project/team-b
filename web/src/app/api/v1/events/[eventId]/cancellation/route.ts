import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, readJson, uuid } from "@/api/request";
import { eventCancellationInput } from "@/events/event-input";
import { cancelEvent } from "@/events/mutations";

export const runtime = "nodejs";

/** API-EV-12：本人の公開済み・未終了・未中止のイベントの中止。pending の編集申請を同時に取り下げる。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ eventId: string }>;
}>({
  async POST(request, context, viewer, mutation) {
    const { eventId } = parsePathParams(await context.params, { eventId: uuid });
    const body = await readJson(request, eventCancellationInput);
    const { db } = await import("@/db/client");
    return cancelEvent(db, viewer, eventId, body, mutation);
  },
});
