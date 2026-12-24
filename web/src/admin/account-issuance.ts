import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { recordAuditLogs } from "@/api/audit-log";
import { assertExpectedVersion, commitMutation } from "@/api/mutation";
import type { MutationRequest } from "@/api/request";
import { ApiError } from "@/api/response";
import type { AccessReader } from "@/auth/access";
import { provisionAccounts, UsernameTakenError } from "@/auth/account-provisioning";
import { authorizeAdminEntry } from "@/auth/admin";
import { getAuthSecret } from "@/auth/server";
import { createSetupLinks, unusablePasswordHash } from "@/auth/setup-links";
import { account, passkey, session, user } from "@/db/auth-schema";
import type { db } from "@/db/client";
import { communityUsers, identityRecords, passwordSetupLinks, profileRevisions, profiles } from "@/db/schema";
import type { AccountIssue, PasswordReset, PasswordResetBatch } from "./account-input";
import { displayName } from "./users";

/**
 * 学校管理者によるアカウントの発行と、設定用リンクの発行し直し（API-US-07〜09、API設計書 §20）。
 *
 * - パスワードには、だれも知らない乱数のハッシュを設定し、本人が設定用リンクで決めるまでログインできないようにする。
 *   ハッシュの計算は時間がかかるため、行をロックする前に1回だけ行う。
 * - 設定用リンクは、最初の成功応答だけで返す。再送では、発行済みであることだけを返す。
 * - 操作者の行は通報の受付が待つため（上限2秒）、書き込みは人数分をまとめて送り、ロックする時間を短くする。
 */

type Database = Pick<typeof db, "transaction">;
type Mutation = Parameters<typeof commitMutation>[1];
type Context = Parameters<Mutation["execute"]>[0];

type SetupLink = {
  userId: string; username: string; displayName: string | null; baseRole: "student" | "alumni" | "staff";
  privateRealName: string; setupUrl: string;
};
type SkipReason = "not_found" | "not_allowed" | "already_set" | "batch_mismatch";
type Skipped = { username: string; reason: SkipReason };
type Issued = { links: SetupLink[]; expiresAt: Date | null; skipped: Skipped[] | null };

type Input<Body> = { actorId: string; request: MutationRequest; body: Body };

/** 更新を確定し、最初の成功応答にだけリンク・期限・対象外の理由を付ける。 */
async function commitWithLinks(
  database: Database,
  mutation: Omit<Mutation, "authorizeEntry" | "execute"> & {
    execute: (context: Context) => Promise<Awaited<ReturnType<Mutation["execute"]>> & Issued>;
  },
) {
  let issued: Issued | null = null;
  const { data: operation, ...result } = await commitMutation(database, {
    ...mutation,
    authorizeEntry: authorizeAdminEntry(mutation.actorId, "school"),
    async execute(context) {
      const { links, expiresAt, skipped, ...saved } = await mutation.execute(context);
      issued = { links, expiresAt, skipped };
      return saved;
    },
  });
  const { links, expiresAt, skipped } = (result.replayed ? null : issued as Issued | null)
    ?? { links: null, expiresAt: null, skipped: null };
  return { ...result, data: { operation, links, expiresAt: expiresAt?.toISOString() ?? null, skipped } };
}

/**
 * リンクと組にする利用者の情報を、`userIds` の順に、登録済みの値で返す。別の人の名前とリンクを組み合わせて渡さないため、
 * 入力された値は使わない。表示名は、プロフィール非表示中なら null（審査前の表示名を返さない）。
 */
async function describeLinks(tx: AccessReader, userIds: readonly string[], urls: ReadonlyMap<string, string>): Promise<SetupLink[]> {
  const rows = await tx.select({
    userId: communityUsers.userId, username: user.username, displayName,
    baseRole: communityUsers.baseRole, privateRealName: identityRecords.privateRealName,
  }).from(communityUsers)
    .innerJoin(user, eq(user.id, communityUsers.userId))
    .innerJoin(identityRecords, eq(identityRecords.userId, communityUsers.userId))
    .innerJoin(profiles, eq(profiles.userId, communityUsers.userId))
    .innerJoin(profileRevisions, and(eq(profileRevisions.id, profiles.currentRevisionId), eq(profileRevisions.userId, profiles.userId)))
    .where(inArray(communityUsers.userId, [...userIds]));
  const byId = new Map(rows.map((row) => [row.userId, row]));
  return userIds.map((userId) => {
    const row = byId.get(userId);
    const setupUrl = urls.get(userId);
    if (!row?.username || !setupUrl) throw new Error("設定用リンクの対象の情報が揃っていません。");
    return { ...row, username: row.username, setupUrl };
  });
}

/** API-US-07：アカウントを発行する。1人でも条件に合わなければ、誰も発行しない。 */
export async function issueAccounts(database: Database, { actorId, request, body }: Input<AccountIssue>) {
  const [secret, passwordHash] = await Promise.all([getAuthSecret(), unusablePasswordHash()]);
  const { accounts } = body;
  try {
    return await commitWithLinks(database, {
      actorId, request, body,
      async authorizeReplay(_context, original) {
        if (original.resource.type !== "account_batch") throw new ApiError("NOT_FOUND");
      },
      async execute({ tx, now }) {
        const batchId = randomUUID();
        const userIds = await provisionAccounts(tx, accounts, { passwordHash, passwordChangeRequired: false, now });
        const orderedIds = accounts.map(({ username }) => userIds.get(username)!);
        const { urls, expiresAt } = await createSetupLinks(tx, orderedIds, { batchId, now, secret });
        await recordAuditLogs(tx, orderedIds.map((targetId) => ({
          action: "account.issued" as const, actorId, targetId, after: { batchId }, at: now,
        })));
        return {
          status: 201, resource: { type: "account_batch", id: batchId }, version: null, state: "issued",
          affectedCount: accounts.length, links: await describeLinks(tx, orderedIds, urls), expiresAt, skipped: null,
        };
      },
    });
  } catch (error) {
    if (!(error instanceof UsernameTakenError)) throw error;
    throw new ApiError("USERNAME_TAKEN", {
      fields: accounts.flatMap(({ username }, index) => error.usernames.has(username)
        ? [{ path: `accounts.${index}.username`, code: "taken", message: "このログインIDは発行済みです。" }] : []),
    });
  }
}

/**
 * ロック済みの利用者のパスワードを使えない値に替え、新しい設定用リンクを発行する。旧パスワード・全セッション・登録済みのパスキー・
 * 前のリンクは、この時点で使えなくなる。停止・所属・権限・プロフィールは変えない。
 */
async function resetCredentials(
  { tx, now }: Context, userIds: readonly string[],
  { actorId, batchId, passwordHash, secret }: { actorId: string; batchId: string | null; passwordHash: string; secret: string },
): Promise<{ links: SetupLink[]; expiresAt: Date }> {
  const ids = [...userIds];
  // ロックの順は 利用者 → 設定用リンク → 認証情報。セッションの削除は、認証情報の行をロックした後に行う（sign-in-check.ts）。
  const { urls, expiresAt } = await createSetupLinks(tx, ids, { batchId, now, secret });
  const credentials = await tx.update(account).set({ password: passwordHash })
    .where(and(inArray(account.userId, ids), eq(account.providerId, "credential"))).returning({ id: account.id });
  if (credentials.length !== ids.length) throw new Error("再発行の対象の認証情報が揃っていません。");
  // 第三者が登録したパスキーでログインされ続けないよう、すべて消す。セッションより先に消す（sign-in-check.ts）。
  await tx.delete(passkey).where(inArray(passkey.userId, ids));
  await tx.delete(session).where(inArray(session.userId, ids));
  await recordAuditLogs(tx, ids.map((targetId) => ({
    action: "account.password_reset" as const, actorId, targetId, at: now, ...(batchId && { after: { batchId } }),
  })));
  return { links: await describeLinks(tx, ids, urls), expiresAt };
}

/** API-US-08：利用者1人の設定用リンクを発行し直す。学校管理者は対象にできない。 */
export async function resetPassword(
  database: Database, { actorId, userId, request, body }: Input<PasswordReset> & { userId: string },
) {
  const [secret, passwordHash] = await Promise.all([getAuthSecret(), unusablePasswordHash()]);
  async function loadTarget(tx: AccessReader) {
    const [target] = await tx.select({
      schoolManager: communityUsers.schoolManager, version: communityUsers.version,
      eligibilityStatus: communityUsers.eligibilityStatus, provisioningStatus: communityUsers.provisioningStatus,
    }).from(communityUsers).where(eq(communityUsers.userId, userId));
    if (!target) throw new ApiError("NOT_FOUND");
    if (target.schoolManager) throw new ApiError("FORBIDDEN");
    return target;
  }
  return commitWithLinks(database, {
    actorId, request, body,
    resolveUserIds: async () => [userId],
    async authorizeReplay({ tx }, original) {
      await loadTarget(tx);
      if (original.resource.type !== "user" || original.resource.id !== userId) throw new ApiError("NOT_FOUND");
    },
    async execute(context) {
      const target = await loadTarget(context.tx);
      if (target.provisioningStatus !== "ready" || target.eligibilityStatus !== "verified") throw new ApiError("STATE_CONFLICT");
      assertExpectedVersion(target.version, body.expectedVersion);
      const version = target.version + 1;
      await context.tx.update(communityUsers).set({ passwordChangeRequired: false, version }).where(eq(communityUsers.userId, userId));
      const issued = await resetCredentials(context, [userId], { actorId, batchId: null, passwordHash, secret });
      return { status: 200, resource: { type: "user", id: userId }, version, state: "reset", ...issued, skipped: null };
    },
  });
}

/**
 * API-US-09：指定した発行・一括再発行で作ったリンクが、まだ使われていない利用者だけを、まとめて発行し直す。
 * 本人が設定した利用者と、その後に別の操作で発行し直した利用者は変えず、理由を返す。
 */
export async function resetPasswordBatch(database: Database, { actorId, request, body }: Input<PasswordResetBatch>) {
  const [secret, passwordHash] = await Promise.all([getAuthSecret(), unusablePasswordHash()]);
  const { batchId: sourceBatchId, usernames } = body;

  async function loadTargets(tx: AccessReader) {
    return tx.select({
      username: user.username, userId: user.id, version: communityUsers.version, schoolManager: communityUsers.schoolManager,
      eligibilityStatus: communityUsers.eligibilityStatus, provisioningStatus: communityUsers.provisioningStatus,
      usedAt: passwordSetupLinks.usedAt, batchId: passwordSetupLinks.batchId,
    }).from(user)
      .leftJoin(communityUsers, eq(communityUsers.userId, user.id))
      .leftJoin(passwordSetupLinks, eq(passwordSetupLinks.userId, user.id))
      .where(inArray(user.username, usernames));
  }
  type Target = Awaited<ReturnType<typeof loadTargets>>[number];
  function skipReason(target: Target | undefined): SkipReason | null {
    if (!target) return "not_found";
    if (target.version === null || target.schoolManager || target.provisioningStatus !== "ready"
      || target.eligibilityStatus !== "verified") return "not_allowed";
    if (target.usedAt) return "already_set";
    return target.batchId === sourceBatchId ? null : "batch_mismatch";
  }

  return commitWithLinks(database, {
    actorId, request, body,
    resolveUserIds: async (tx) => (await loadTargets(tx)).map(({ userId }) => userId),
    async authorizeReplay(_context, original) {
      if (original.resource.type !== "account_batch") throw new ApiError("NOT_FOUND");
    },
    async execute(context) {
      const { tx } = context;
      const targets = new Map((await loadTargets(tx)).map((target) => [target.username, target]));
      context.requireLockedUsers(...[...targets.values()].filter(({ version }) => version !== null).map(({ userId }) => userId));

      const skipped: Skipped[] = [];
      const eligible: Target[] = [];
      for (const username of usernames) {
        const target = targets.get(username);
        const reason = skipReason(target);
        if (reason) skipped.push({ username, reason });
        else eligible.push(target!);
      }

      const batchId = randomUUID();
      const saved = {
        status: 200 as const, resource: { type: "account_batch", id: batchId }, version: null, state: "reset",
        affectedCount: eligible.length, skipped,
      };
      if (eligible.length === 0) return { ...saved, links: [], expiresAt: null };
      const ids = eligible.map(({ userId }) => userId);
      await tx.update(communityUsers).set({ passwordChangeRequired: false, version: sql`${communityUsers.version} + 1` })
        .where(inArray(communityUsers.userId, ids));
      return { ...saved, ...await resetCredentials(context, ids, { actorId, batchId, passwordHash, secret }) };
    },
  });
}
