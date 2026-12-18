import { defineAuthorizedApiRoute } from "@/api/authorized-route";
import { parseQuery, readJson } from "@/api/request";
import { channelCreateSchema } from "@/channels/input";
import { createChannel } from "@/channels/mutations";
import { listChannels, parseChannelListQuery } from "@/channels/reads";

export const runtime = "nodejs";

/**
 * API-CH-01：チャンネル一覧（CH-01）。停止していない利用者が利用できる。公開中のチャンネルだけ。
 * API-CH-02：チャンネルの作成（CH-03）。プロフィール公開中の全所属の利用者が利用できる。
 * DBクライアントは要求時に読み込み、ビルド時にDB接続情報を必要としない。
 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAuthorizedApiRoute({
  async GET(request, _context, viewer) {
    const query = parseChannelListQuery(new URL(request.url));
    const { db } = await import("@/db/client");
    return db.transaction((reader) => listChannels(reader, viewer, query),
      { isolationLevel: "repeatable read", accessMode: "read only" });
  },
  async POST(request, _context, viewer, input) {
    parseQuery(new URL(request.url), {});
    const body = await readJson(request, channelCreateSchema);
    const { db } = await import("@/db/client");
    return createChannel(db, viewer.userId, input, body);
  },
});
