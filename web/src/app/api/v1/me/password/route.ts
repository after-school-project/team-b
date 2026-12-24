import { defineActorApiRoute } from "@/api/route";
import { readJson } from "@/api/request";
import { changePassword, passwordChangeSchema, requirePasswordChangeActor } from "@/auth/password-change";
import type { LoginSession } from "@/auth/server";

export const runtime = "nodejs";

/**
 * API-COM-03：本人のパスワード変更（AU-01・GE-07）。
 * 停止していない本人だけが利用でき、仮パスワードの変更が必要な利用者とプロフィール非表示中の利用者も利用できる。
 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineActorApiRoute<unknown, LoginSession>({
  async POST(request, _context, actor, input) {
    const { currentPassword, newPassword } = await readJson(request, passwordChangeSchema);
    return changePassword({ actor, request: input, currentPassword, newPassword });
  },
}, (request) => requirePasswordChangeActor(request.headers));
