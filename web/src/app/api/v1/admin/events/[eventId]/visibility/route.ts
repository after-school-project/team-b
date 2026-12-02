import { defineAdminApiRoute } from "@/api/admin-route";
import { parsePathParams, readJson, uuid } from "@/api/request";
import { changeEventVisibility, eventVisibilityInput } from "@/events/admin-mutations";

export const runtime = "nodejs";

/** API-AE-06：イベントの強制非表示・復元。理由は任意で、監査ログを記録する。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute<{
  params: Promise<{ eventId: string }>;
}>("any", {
  async POST(request, context, viewer, input) {
    const { eventId } = parsePathParams(await context.params, { eventId: uuid });
    const change = await readJson(request, eventVisibilityInput);
    const { db } = await import("@/db/client");
    return changeEventVisibility(db, viewer.userId, eventId, change, input);
  },
});
