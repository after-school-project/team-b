import { defineAdminApiRoute } from "@/api/admin-route";
import { parsePathParams, readJson, uuid } from "@/api/request";
import { decideEventRequest, eventDecisionInput, requireEventRejectionReason } from "@/events/admin-mutations";

export const runtime = "nodejs";

/** API-AE-03：イベント申請の承認・却下。却下理由は必須。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute<{
  params: Promise<{ requestId: string }>;
}>("any", {
  async POST(request, context, viewer, input) {
    const { requestId } = parsePathParams(await context.params, { requestId: uuid });
    const decision = await readJson(request, eventDecisionInput);
    requireEventRejectionReason(decision);
    const { db } = await import("@/db/client");
    return decideEventRequest(db, viewer.userId, requestId, decision, input);
  },
});
