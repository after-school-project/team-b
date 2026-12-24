import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { recordAuditLog } from "@/api/audit-log";
import { commitMutation } from "@/api/mutation";
import type { MutationRequest } from "@/api/request";
import { ApiError } from "@/api/response";
import { passkey } from "@/db/auth-schema";
import { authorizeActiveEntry, loadAccessState, requireActive, type AccessReader } from "./access";
import { maxPasskeys, recentLoginExpiry, type PasskeySettings } from "./passkey-rules";
import { getLoginSession, type LoginSession } from "./server";

async function database() {
  return (await import("@/db/client")).db;
}

/** 一覧（API-COM-04）と削除（API-COM-05）の入口。利用中の本人だけを通す。 */
export async function requirePasskeyOwner(headers: Headers): Promise<LoginSession> {
  const login = await getLoginSession(headers);
  if (!login) throw new ApiError("AUTH_REQUIRED");
  requireActive(await loadAccessState(await database(), login.userId));
  return login;
}

/** パスキーでログインしてから10分以内か。この間は、現在のパスワードなしで新しいパスワードを決められる（TECH-10）。 */
export function isRecentPasskeyLogin({ loginMethod, loggedInAt }: LoginSession, now: Date): boolean {
  return loginMethod === "passkey" && recentLoginExpiry(loggedInAt, now) !== null;
}

/** API-COM-04：本人の登録済みのパスキーと、このセッションでできる操作。公開鍵・認証器の識別情報は読まない。 */
export async function loadPasskeySettings(reader: AccessReader, login: LoginSession): Promise<PasskeySettings> {
  const rows = await reader.select({ id: passkey.id, name: passkey.name, createdAt: passkey.createdAt })
    .from(passkey).where(eq(passkey.userId, login.userId)).orderBy(asc(passkey.createdAt), asc(passkey.id));
  const now = new Date();
  const recentLoginExpiresAt = recentLoginExpiry(login.loggedInAt, now);
  return {
    passkeys: rows.map(({ id, name, createdAt }) => {
      // 登録の処理が必ず保存する。生成したモデルでは、どちらも空を許す列になっている。
      if (name === null || !createdAt) throw new Error("パスキーの名前か登録日時がありません。");
      return { id, name, createdAt: createdAt.toISOString() };
    }),
    canRegister: recentLoginExpiresAt !== null && rows.length < maxPasskeys,
    currentPasswordRequired: !isRecentPasskeyLogin(login, now),
    recentLoginExpiresAt: recentLoginExpiresAt?.toISOString() ?? null,
  };
}

/** 画面（GE-07）に渡す、10分の期限までの残り（ミリ秒）。過ぎていれば null。 */
export function recentLoginRemaining({ recentLoginExpiresAt }: PasskeySettings): number | null {
  return recentLoginExpiresAt === null ? null : Date.parse(recentLoginExpiresAt) - Date.now();
}

export async function getPasskeySettings(login: LoginSession): Promise<PasskeySettings> {
  return loadPasskeySettings(await database(), login);
}

/** API-COM-05：本人のパスキーを1件削除する。操作中のセッションは続く。他人のものは、存在しないIDと同じ404にする。 */
export async function deletePasskey(
  { userId, passkeyId, request }: { userId: string; passkeyId: string; request: MutationRequest },
) {
  return commitMutation(await database(), {
    actorId: userId,
    request,
    body: { confirmed: true },
    authorizeEntry: authorizeActiveEntry(userId),
    async authorizeReplay(_context, original) {
      if (original.resource.type !== "passkey" || original.resource.id !== passkeyId) throw new ApiError("NOT_FOUND");
    },
    async execute({ tx, now }) {
      const deleted = await tx.delete(passkey).where(and(eq(passkey.id, passkeyId), eq(passkey.userId, userId)))
        .returning({ id: passkey.id });
      if (deleted.length === 0) throw new ApiError("NOT_FOUND");
      await recordAuditLog(tx, { action: "passkey.deleted", actorId: userId, targetId: userId, at: now });
      return { status: 200, resource: { type: "passkey", id: passkeyId }, version: null, state: "deleted" };
    },
  });
}
