import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parseQuery } from "@/api/request";
import { readHome } from "@/home/home";

export const runtime = "nodejs";

/**
 * API-COM-02：ホーム（GE-01）。停止していない、利用資格確認済みの利用者が利用できる。
 * 停止中は共通の入口で 403 ACCOUNT_SUSPENDED とし、本文・件数を返さない。
 * 4領域と未読件数は同じスナップショットから読む。DBクライアントは要求時に読み込み、ビルド時にDB接続情報を必要としない。
 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute({
  async GET(request, _context, viewer) {
    parseQuery(new URL(request.url), {});
    const { db } = await import("@/db/client");
    const referenceTime = new Date();
    const data = await db.transaction((tx) => readHome(tx, viewer, referenceTime), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
    return { data };
  },
});
