import { defineActorApiRoute } from "@/api/route";
import { parseQuery } from "@/api/request";
import { getPasskeySettings, requirePasskeyOwner } from "@/auth/passkeys";
import type { LoginSession } from "@/auth/server";

export const runtime = "nodejs";

/** API-COM-04：本人の登録済みのパスキーと、このセッションでできる操作（GE-07）。プロフィール非表示中も利用できる。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineActorApiRoute<unknown, LoginSession>({
  async GET(request, _context, login) {
    parseQuery(new URL(request.url), {});
    return { data: await getPasskeySettings(login) };
  },
}, (request) => requirePasskeyOwner(request.headers));
