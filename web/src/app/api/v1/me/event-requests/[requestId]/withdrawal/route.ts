import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parsePathParams, readJson, uuid } from "@/api/request";
import { eventRequestWithdrawalInput } from "@/events/event-input";
import { withdrawEventRequest } from "@/events/mutations";

export const runtime = "nodejs";

/** API-EV-10：本人の pending 申請の取り下げ。取り下げた申請は閲覧専用で、再開できない。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute<{
  params: Promise<{ requestId: string }>;
}>({
  async POST(request, context, viewer, mutation) {
    const { requestId } = parsePathParams(await context.params, { requestId: uuid });
    const body = await readJson(request, eventRequestWithdrawalInput);
    const { db } = await import("@/db/client");
    return withdrawEventRequest(db, viewer, requestId, body, mutation);
  },
});
