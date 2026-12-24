import "server-only";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { recordAuditLog } from "@/api/audit-log";
import { commitMutation } from "@/api/mutation";
import type { MutationRequest } from "@/api/request";
import { ApiError, rateLimited } from "@/api/response";
import { account, session } from "@/db/auth-schema";
import { operationReceipts } from "@/db/moderation-schema";
import { communityUsers } from "@/db/schema";
import { loadAccessState, loadLoginId, requireNotSuspended, type AccessReader } from "./access";
import { isCommonPassword } from "./common-passwords";
import { keyedDigest } from "./keyed-digest";
import { loginAttempts } from "./login-attempt-limit";
import {
  containsUsername, currentPasswordErrors, isSamePassword, newPasswordErrors, passwordLengthError,
  type CurrentPasswordErrorCode, type NewPasswordErrorCode,
} from "./password-rules";
import { isRecentPasskeyLogin } from "./passkeys";
import { getAuthSecret, getLoginSession, type LoginSession } from "./server";
import { credentialOf } from "./sign-in-check";

/** 条件の判定はすべて `changePassword` で行う。Zod の min・max は文字数の数え方が違うため使わない。 */
export const passwordChangeSchema = z.object({ currentPassword: z.string().optional(), newPassword: z.string() });

async function database() {
  return (await import("@/db/client")).db;
}

/** 停止中・発行未完了を拒否する。パスワードの変更が必要な利用者は通す。 */
async function requireChangeable(reader: AccessReader, userId: string): Promise<void> {
  requireNotSuspended(await loadAccessState(reader, userId));
}

export async function requirePasswordChangeActor(headers: Headers): Promise<LoginSession> {
  const actor = await getLoginSession(headers);
  if (!actor) throw new ApiError("AUTH_REQUIRED");
  await requireChangeable(await database(), actor.userId);
  return actor;
}

export function newPasswordError(code: NewPasswordErrorCode): ApiError {
  return new ApiError("VALIDATION_FAILED", { fields: [{ path: "newPassword", code, message: newPasswordErrors[code] }] });
}

function currentPasswordError(code: CurrentPasswordErrorCode): ApiError {
  return new ApiError("VALIDATION_FAILED", {
    fields: [{ path: "currentPassword", code, message: currentPasswordErrors[code] }],
  });
}

/** 現在のパスワードを知らなくても判定できる条件。`same_as_current` は照合の後にだけ判定する。 */
export function findNewPasswordError(newPassword: string, username: string): NewPasswordErrorCode | null {
  const length = passwordLengthError(newPassword);
  if (length) return length;
  if (containsUsername(newPassword, username)) return "contains_username";
  return isCommonPassword(newPassword) ? "too_common" : null;
}

type PasswordChange = {
  actor: LoginSession;
  request: MutationRequest;
  currentPassword: string | undefined;
  newPassword: string;
};

/**
 * 本人のパスワードを変更する（API設計書 §20）。
 *
 * 確認の順は、利用状態（`requirePasswordChangeActor`）→ 回数制限 → 新しいパスワードの条件 → 現在のパスワード。
 * ハッシュの計算は時間がかかるため、利用者の行をロックする前に済ませる。ロックの後に、利用状態と、照合したハッシュから
 * 変わっていないことを確認し直す。パスワードの更新・「変更が必要」の解除・他のセッションの削除・監査は同時に確定する。
 *
 * パスキーでログインしてから10分以内なら、現在のパスワードを省略できる（TECH-10）。本人の確認は済んでいるため、省略したときは
 * 回数制限を適用しない。パスワードを忘れて失敗を重ねた本人が、パスキーでログインしても変更できなくなるのを防ぐ。
 * 失敗回数は、変更が確定した後にだけ数え直す。
 */
export async function changePassword({ actor, request, currentPassword, newPassword }: PasswordChange) {
  const { userId, sessionId } = actor;
  const db = await database();
  const [secret, username] = await Promise.all([getAuthSecret(), loadLoginId(db, userId)]);
  const attempts = loginAttempts(db, secret, username);

  const verifiedByPasskey = !currentPassword && isRecentPasskeyLogin(actor, new Date());
  if (!verifiedByPasskey) {
    const limited = await attempts.retryAfter();
    if (limited !== null) throw rateLimited(limited);
  }
  const invalid = findNewPasswordError(newPassword, username);
  if (invalid) throw newPasswordError(invalid);
  if (currentPassword) {
    const reserved = await attempts.reserve();
    if (reserved !== null) throw rateLimited(reserved);
  }

  // 認証情報は操作記録より先に読む。記録がなければ、読んだハッシュは同じ再送キーの変更が確定する前のものだと分かる
  // （逆順だと、並行した最初の要求が間で確定したとき、正しい再送を「現在のパスワードが違う」と判定してしまう）。
  const [credential] = await db.select({ password: account.password }).from(account).where(credentialOf(userId));
  // 変更後の再送では、送られた「現在のパスワード」はもう現在のものではない。操作記録があれば照合せず、記録との一致だけを確認する。
  const [receipt] = await db.select({ id: operationReceipts.id }).from(operationReceipts).where(and(
    eq(operationReceipts.actorId, userId), eq(operationReceipts.requestKey, request.requestKey),
  ));
  // 省略した要求の再送は、10分を過ぎていても、最初の結果を返せるように記録との一致で判定する。
  if (!receipt && !currentPassword && !verifiedByPasskey) throw currentPasswordError("required");
  const replacement = receipt ? null : await preparePassword(credential?.password, currentPassword || null, newPassword);

  // 現在のパスワードを確認できたので、ログインに成功したときと同じく、失敗回数を数え直す。
  if (replacement && currentPassword) await attempts.clear();
  if (replacement?.same) throw newPasswordError("same_as_current");

  const result = await commitMutation(db, {
    actorId: userId,
    request,
    // 操作記録の照合用のハッシュからパスワードを推測できないよう、秘密値で変換した値だけを渡す。
    // 省略した要求は値の数が違うため、現在のパスワードを付けた要求と一致しない。
    body: { passwords: keyedDigest(secret, "password-change", [userId, ...(currentPassword ? [currentPassword] : []), newPassword]) },
    authorizeEntry: (tx) => requireChangeable(tx, userId),
    async authorizeReplay(_context, original) {
      if (original.resource.type !== "user" || original.resource.id !== userId) throw new ApiError("NOT_FOUND");
    },
    async execute({ tx, now }) {
      // ロックの順は、再発行コマンドと同じ「利用者の行 → 認証情報の行」。セッションの削除は、認証情報の行をロックした後に行う
      // （同時に進むログインとの順序を決めるため。sign-in-check.ts）。
      const [current] = await tx.select({ id: account.id, password: account.password }).from(account)
        .where(credentialOf(userId)).for("update");
      // 照合の後に、再発行など別の処理でパスワードが変わっていれば上書きしない。
      if (!replacement || !current || current.password !== replacement.verifiedHash) throw new ApiError("STATE_CONFLICT");
      if (verifiedByPasskey) {
        // 照合したパスワードの代わりに、このセッションが本人の確認になる。再発行などで消されていれば変更しない。
        const [login] = await tx.select({ id: session.id }).from(session)
          .where(and(eq(session.id, sessionId), eq(session.userId, userId)));
        if (!login) throw new ApiError("STATE_CONFLICT");
      }

      await tx.update(account).set({ password: replacement.newHash }).where(eq(account.id, current.id));
      // 管理者が開いている画面の操作と競合させないため、version は変えない。
      const [user] = await tx.update(communityUsers).set({ passwordChangeRequired: false })
        .where(eq(communityUsers.userId, userId)).returning({ version: communityUsers.version });
      await tx.delete(session).where(and(eq(session.userId, userId), ne(session.id, sessionId)));
      await recordAuditLog(tx, { action: "account.password_changed", actorId: userId, targetId: userId, at: now });
      return { status: 200, resource: { type: "user", id: userId }, version: user.version, state: "changed" };
    },
  });
  // 再送の内容が一致したら、確保した1回分だけを戻す。最初の変更より後の失敗は、再送で消さない。
  if (!replacement) await attempts.release();
  // パスワードを照合していないときは、変更できた場合だけ数え直す。再送では、変更より後の失敗を消さない。
  if (verifiedByPasskey && !result.replayed) await attempts.clear();
  return result;
}

/**
 * 現在のパスワードを照合し、新しいパスワードのハッシュを計算する。誤りは422とし、確保した1回分を失敗として残す。
 * パスキーで確認済みなら `currentPassword` は null で、今と同じパスワードかどうかだけを調べる。
 */
async function preparePassword(hash: string | null | undefined, currentPassword: string | null, newPassword: string) {
  if (!hash) throw new Error("利用者の認証情報が見つかりません。");
  if (currentPassword !== null && !await verifyPassword({ hash, password: currentPassword })) throw currentPasswordError("incorrect");
  const same = currentPassword === null
    ? await verifyPassword({ hash, password: newPassword }) : isSamePassword(currentPassword, newPassword);
  return { verifiedHash: hash, newHash: await hashPassword(newPassword), same };
}
