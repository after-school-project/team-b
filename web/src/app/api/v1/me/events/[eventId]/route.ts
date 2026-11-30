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
    const referenceTime = new Date();
    // 本体・表示元の版・申請を同じスナップショットで読み、版番号と本文の組み合わせを一致させる。
    const data = await db.transaction((tx) => loadMyEvent(tx, viewer, eventId, referenceTime), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
    return { data };
  },
});
