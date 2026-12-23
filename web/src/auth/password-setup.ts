import "server-only";
import { hashPassword } from "better-auth/crypto";
import { getIP } from "better-auth/api";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { recordAuditLog } from "@/api/audit-log";
import { commitMutation } from "@/api/mutation";
import type { MutationRequest } from "@/api/request";
import { ApiError, rateLimited } from "@/api/response";
import { account, session, user } from "@/db/auth-schema";
import { operationReceipts } from "@/db/moderation-schema";
import { communityUsers, passwordSetupLinks } from "@/db/schema";
import type { AccessReader } from "./access";
import { keyedDigest } from "./keyed-digest";
import { loginAttempts } from "./login-attempt-limit";
import { findNewPasswordError, newPasswordError } from "./password-change";
import { consumeFixedWindow } from "./rate-limit-storage";
import { getAuthSecret } from "./server";
import { setupTokenHash } from "./setup-links";
import { credentialOf } from "./sign-in-check";
import { authWebOptions } from "./web-config";

/**
 * 設定用リンクによるパスワードの設定（API-SET-01・02、API設計書 §20）。
 *
 * 未ログインで使う。判定にはリンクだけを使い、ログイン中のセッションがあっても参照しない。使えないリンクは、期限切れ・
 * 使用済み・発行し直し済み・存在しない・形式の誤りを区別せず、すべて同じ 404 NOT_FOUND にする。
 */

export const setupCheckSchema = z.strictObject({ token: z.string() });
/** 新しいパスワードの条件は `findNewPasswordError` で判定する（文字数の数え方が Zod の min・max と違うため）。 */
export const passwordSetupSchema = z.strictObject({ token: z.string(), newPassword: z.string() });

/** 送信元IPごとの回数制限。学校の1つの回線から多人数が使うため、ログイン（login-rate-limit.ts）と同じ値にする。 */
export const setupRateLimit: { window: number; max: number } = { window: 60, max: 300 };

async function database() {
  return (await import("@/db/client")).db;
}

/** 2つのAPIを別々に数える。本文を読む前に呼ぶ。 */
export async function limitSetupRequests(headers: Headers, operation: "check" | "set"): Promise<void> {
  const ip = getIP(headers, authWebOptions()) ?? "unknown";
  const result = await consumeFixedWindow(await database(), `password-setup-${operation}:${ip}`, setupRateLimit, Date.now());
  if (!result.allowed) throw rateLimited(result.retryAfter);
}

/** トークンに対応するリンクの行。発行し直すと前のトークンの値は残らないため、前のリンクでは見つからない。 */
async function findLink(reader: AccessReader, tokenHash: string) {
  const [link] = await reader.select({
    userId: passwordSetupLinks.userId, username: user.username,
    // 期限はDBの現在時刻で判定する。トランザクションの開始時刻で固定される now() は使わない。
    usable: sql<boolean>`${and(isNull(passwordSetupLinks.usedAt), sql`${passwordSetupLinks.expiresAt} > clock_timestamp()`)}`,
  }).from(passwordSetupLinks)
    .innerJoin(user, eq(user.id, passwordSetupLinks.userId))
    .innerJoin(communityUsers, eq(communityUsers.userId, passwordSetupLinks.userId))
    .where(and(
      eq(passwordSetupLinks.tokenHash, tokenHash),
      eq(communityUsers.provisioningStatus, "ready"), eq(communityUsers.eligibilityStatus, "verified"),
    ));
  if (!link?.username) throw new ApiError("NOT_FOUND");
  return { ...link, username: link.username };
}

/** API-SET-01：リンクが使えるかを確認し、対象のログインIDを返す。リンクを使用済みにせず、開いた記録も残さない。 */
export async function checkSetupLink(token: string): Promise<{ username: string }> {
  const { username, usable } = await findLink(await database(), setupTokenHash(await getAuthSecret(), token));
  if (!usable) throw new ApiError("NOT_FOUND");
  return { username };
}

/**
 * API-SET-02：本人がパスワードを決める。確認の順は、リンクの行 → 再送の記録 → 未使用・期限内 → 新しいパスワードの条件。
 *
 * 成功した操作の再送を使用済みのリンクとして拒否しないよう、再送かどうかを先に判定する。リンクの行は再送の記録より先に読む。
 * 逆順だと、並行した最初の要求が間で確定したとき、正しい再送を使用済みと判定してしまう。
 * 行をロックした後（`commitMutation`）にも同じ順で確認し直す。再送では何も変更しない。
 */
export async function setUpPassword(
  { request, token, newPassword }: { request: MutationRequest; token: string; newPassword: string },
) {
  const [db, secret] = await Promise.all([database(), getAuthSecret()]);
  const tokenHash = setupTokenHash(secret, token);
  const { userId, username, usable } = await findLink(db, tokenHash);
  const [receipt] = await db.select({ id: operationReceipts.id }).from(operationReceipts).where(and(
    eq(operationReceipts.actorId, userId), eq(operationReceipts.requestKey, request.requestKey),
  ));

  let newHash: string | null = null;
  if (!receipt) {
    if (!usable) throw new ApiError("NOT_FOUND");
    const invalid = findNewPasswordError(newPassword, username);
    if (invalid) throw newPasswordError(invalid);
    // 時間のかかる計算は、リンクと条件を確認した後、行をロックする前に行う。
    newHash = await hashPassword(newPassword);
  }

  async function requireSameLink(reader: AccessReader) {
    const link = await findLink(reader, tokenHash);
    if (link.userId !== userId) throw new ApiError("NOT_FOUND");
    return link;
  }

  const result = await commitMutation(db, {
    // リンクを持つ人が本人であることまでは確認できないが、操作者は対象の利用者とする。
    actorId: userId,
    request,
    // 操作記録の照合用のハッシュからパスワードを推測できないよう、秘密値で変換した値だけを渡す。
    body: { setup: keyedDigest(secret, "password-setup", [userId, token, newPassword]) },
    // 停止中の利用者も設定できる。発行し直されていれば、再送でも 404 にする。
    async authorizeEntry(tx) {
      await requireSameLink(tx);
    },
    async authorizeReplay(_context, original) {
      if (original.resource.type !== "user" || original.resource.id !== userId) throw new ApiError("NOT_FOUND");
    },
    async execute({ tx, now }) {
      const { usable: stillUsable } = await requireSameLink(tx);
      if (!stillUsable || !newHash) throw new ApiError("NOT_FOUND");

      // ロックの順は 利用者 → 設定用リンク → 認証情報。セッションの削除は、認証情報の行をロックした後に行う（sign-in-check.ts）。
      await tx.update(passwordSetupLinks).set({ usedAt: now }).where(eq(passwordSetupLinks.userId, userId));
      const credentials = await tx.update(account).set({ password: newHash }).where(credentialOf(userId)).returning({ id: account.id });
      if (credentials.length !== 1) throw new Error("設定の対象の認証情報が見つかりません。");
      // 管理者が開いている画面の操作と競合させないため、version は変えない。
      const [updated] = await tx.update(communityUsers).set({ passwordChangeRequired: false })
        .where(eq(communityUsers.userId, userId)).returning({ version: communityUsers.version });
      await tx.delete(session).where(eq(session.userId, userId));
      await recordAuditLog(tx, { action: "account.password_setup", actorId: userId, targetId: userId, at: now });
      return { status: 200, resource: { type: "user", id: userId }, version: updated.version, state: "set" };
    },
  });
  // 新しいパスワードでログインできるよう、失敗回数を数え直す。再送では、設定より後の失敗を消さない。
  if (!result.replayed) await loginAttempts(db, secret, username).clear();
  return result;
}
