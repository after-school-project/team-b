import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import { and, count, eq, gt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { recordAuditLog } from "@/api/audit-log";
import { ApiError } from "@/api/response";
import * as schema from "@/db/auth-schema";
import { communityUsers } from "@/db/schema";
import { loadAccessState, loadLoginId, requireActive, type AccessReader } from "./access";
import { maxPasskeys, recentLoginExpiry } from "./passkey-rules";

/** 登録（API-AUTH-04・05）を断る理由と、SDK の例外の種類。応答の状態コードと code は http.ts が決める。 */
const refusals = {
  AUTH_REQUIRED: "UNAUTHORIZED",
  ACCOUNT_NOT_READY: "FORBIDDEN",
  ACCOUNT_SUSPENDED: "FORBIDDEN",
  PASSWORD_CHANGE_REQUIRED: "FORBIDDEN",
  RECENT_LOGIN_REQUIRED: "FORBIDDEN",
  PASSKEY_LIMIT_REACHED: "CONFLICT",
} as const;
type Refusal = keyof typeof refusals;

function refuse(code: Refusal): APIError {
  return new APIError(refusals[code], { code });
}

/** 登録しようとしている本人と、その操作に使っているセッション。 */
type Registrant = { userId: string; sessionId: string };

/**
 * 登録してよいかを確かめる。確認の順は、利用状態 → ログインからの時間 → 件数。
 * セッションはDBから読み直す。再発行やパスワードの変更で消されたセッションからは登録できない。
 */
async function requireRegistrable(reader: AccessReader, { userId, sessionId }: Registrant): Promise<void> {
  try {
    requireActive(await loadAccessState(reader, userId));
  } catch (error) {
    if (error instanceof ApiError && Object.hasOwn(refusals, error.code)) throw refuse(error.code as Refusal);
    throw error;
  }
  const now = new Date();
  const [login] = await reader.select({ loggedInAt: schema.session.createdAt }).from(schema.session).where(and(
    eq(schema.session.id, sessionId), eq(schema.session.userId, userId), gt(schema.session.expiresAt, now),
  ));
  if (!login) throw refuse("AUTH_REQUIRED");
  if (!recentLoginExpiry(login.loggedInAt, now)) throw refuse("RECENT_LOGIN_REQUIRED");
  const [registered] = await reader.select({ count: count() }).from(schema.passkey).where(eq(schema.passkey.userId, userId));
  if (registered.count >= maxPasskeys) throw refuse("PASSKEY_LIMIT_REACHED");
}

const registration = new AsyncLocalStorage<{ registrant?: Registrant }>();

/** 認証APIの1つの要求を処理する。その間に {@link authorizeRegistrant} で確かめた本人を、保存の処理が受け取る。 */
export function withRegistration<T>(run: () => Promise<T>): Promise<T> {
  return registration.run({}, run);
}

/** 登録の2つの経路の入口。登録してよい本人かを確かめ、端末に示すログインIDを返す。 */
export async function authorizeRegistrant(reader: AccessReader, registrant: Registrant): Promise<string> {
  await requireRegistrable(reader, registrant);
  const store = registration.getStore();
  if (store) store.registrant = registrant;
  return loadLoginId(reader, registrant.userId);
}

/**
 * Better Auth のDBアダプター。パスキーの追加だけを {@link registerPasskey} に差し替える。
 *
 * プラグインは、応答を検証した後にアダプターの `create` を1回だけ呼んで保存する。この1回を自分のトランザクションで行うことで、
 * 資格・件数の確認、パスキーの追加、監査ログを同時に確定する（DB・ER設計書 §7）。チャレンジの消費は、検証の前に別に確定する。
 */
export function authDatabase<TSchema extends Record<string, unknown>>(database: NodePgDatabase<TSchema>) {
  const adapterFor = (connection: Parameters<typeof drizzleAdapter>[0]) => drizzleAdapter(connection, { provider: "pg", schema });
  return (options: BetterAuthOptions) => {
    const adapter = adapterFor(database)(options);
    const create = adapter.create;
    adapter.create = ((input: Parameters<typeof create>[0]) => input.model === "passkey"
      ? registerPasskey(database, input.data, (tx) => adapterFor(tx)(options).create(input))
      : create(input)) as typeof create;
    return adapter;
  };
}

type Transaction = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

async function registerPasskey<TSchema extends Record<string, unknown>, T>(
  database: NodePgDatabase<TSchema>,
  { userId, credentialID }: { userId?: unknown; credentialID?: unknown },
  insert: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const registrant = registration.getStore()?.registrant;
  // 確認を通っていない呼び出しでは登録しない。
  if (!registrant || registrant.userId !== userId || typeof credentialID !== "string") {
    throw new Error("パスキーを登録する本人を確認できません。");
  }
  return database.transaction(async (transaction) => {
    const tx = transaction as unknown as Transaction;
    await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
    // 再発行・パスワードの変更・別の登録と順に進める。確認は、ロックした後の最新の状態で行う。
    await tx.select({ id: communityUsers.userId }).from(communityUsers).where(eq(communityUsers.userId, registrant.userId)).for("update");
    await requireRegistrable(tx, registrant);
    const [duplicate] = await tx.select({ id: schema.passkey.id }).from(schema.passkey)
      .where(eq(schema.passkey.credentialID, credentialID));
    if (duplicate) throw new APIError("BAD_REQUEST");
    const created = await insert(tx);
    await recordAuditLog(tx, {
      action: "passkey.registered", actorId: registrant.userId, targetId: registrant.userId, at: sql`clock_timestamp()`,
    });
    return created;
  });
}
