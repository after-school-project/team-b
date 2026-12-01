import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, readJson, uuid } from "@/api/request";
import { eventRequestContentInput } from "@/events/event-input";
import { resubmitEventRequest } from "@/events/mutations";

export const runtime = "nodejs";

/** API-EV-11：本人の最新の却下済み申請から新しい申請を作る（却下後の再申請）。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ requestId: string }>;
}>({
  async POST(request, context, viewer, mutation) {
    const { requestId } = parsePathParams(await context.params, { requestId: uuid });
    const body = await readJson(request, eventRequestContentInput);
    const { db } = await import("@/db/client");
    return resubmitEventRequest(db, viewer, requestId, body, mutation);
  },
});
