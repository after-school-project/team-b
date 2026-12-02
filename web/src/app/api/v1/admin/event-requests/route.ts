import { defineAdminApiRoute } from "@/api/admin-route";
import { readAdmin } from "@/auth/admin";
import { listAdminEventRequests, parseAdminEventRequestQuery, syncEndedEventRequests } from "@/events/admin";

export const runtime = "nodejs";

/** API-AE-01：イベント申請の審査一覧。開催終了の期限同期を確定してから、件数と行を同じスナップショットで読む。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute("any", {
  async GET(request, _context, viewer) {
    const query = parseAdminEventRequestQuery(new URL(request.url));
    const { db } = await import("@/db/client");
    await syncEndedEventRequests(db);
    const referenceTime = new Date();
    const { data, page } = await readAdmin(db, viewer.userId,
      (tx, current) => listAdminEventRequests(tx, current, query, referenceTime));
    return { data: { items: data.items.map(({ request }) => request) }, page };
  },
});
