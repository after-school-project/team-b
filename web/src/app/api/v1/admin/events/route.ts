import { defineAdminApiRoute } from "@/api/admin-route";
import { readAdmin } from "@/auth/admin";
import { listAdminEvents, parseAdminEventQuery, syncEndedEventRequests } from "@/events/admin";

export const runtime = "nodejs";

/** API-AE-04：イベントの公開管理一覧。取得できる公開済みの本体だけを列挙する。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute("any", {
  async GET(request, _context, viewer) {
    const query = parseAdminEventQuery(new URL(request.url));
    const { db } = await import("@/db/client");
    await syncEndedEventRequests(db);
    const referenceTime = new Date();
    const { data, page } = await readAdmin(db, viewer.userId,
      (tx, current) => listAdminEvents(tx, current, query, referenceTime));
    return { data: { items: data.items.map(({ event }) => event) }, page };
  },
});
