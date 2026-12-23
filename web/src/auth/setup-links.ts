import "server-only";
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { passwordSetupLinks } from "@/db/schema";
import { keyedDigest } from "./keyed-digest";
import { authOrigin } from "./web-config";

/**
 * 本人がパスワードを決めるための設定用リンク（技術構成・認証方式決定書 §4、TECH-11）。
 * トークンを返すのは発行した直後の1回だけで、DBにはサーバーの秘密値で変換した値だけを置く。ログにも出さない。
 */

const lifetimeMs = 7 * 24 * 60 * 60 * 1000;

type Writer = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, "insert">;

export function setupTokenHash(secret: string, token: string): string {
  return keyedDigest(secret, "password-setup-token", [token]);
}

/**
 * 本人が決めるまで設定しておく、だれも知らない乱数のハッシュ。元の乱数は保存も表示もしない。
 * 空にすると、認証ライブラリが照合を省いて早く応答し、応答時間から発行済みのログインIDだと分かるため使わない。
 * 計算に時間がかかるため、利用者の行をロックする前に、1回の操作につき1回だけ呼ぶ。
 */
export function unusablePasswordHash(): Promise<string> {
  return hashPassword(randomBytes(32).toString("base64url"));
}

/**
 * 利用者ごとに新しいリンクを作り、前のリンクを上書きして無効にする。`now` はロック後のDB時刻を渡す。
 * 利用者の行をロックした後、認証情報の行をロックする前に呼ぶ（DB・ER設計書 §7 のロック順）。
 */
export async function createSetupLinks(
  tx: Writer, userIds: readonly string[], { batchId, now, secret }: { batchId: string | null; now: Date; secret: string },
): Promise<{ urls: Map<string, string>; expiresAt: Date }> {
  const expiresAt = new Date(now.getTime() + lifetimeMs);
  const setupPage = authOrigin() + "/setup#";
  const links = userIds.map((userId) => ({ userId, token: randomBytes(32).toString("base64url") }));
  await tx.insert(passwordSetupLinks).values(links.map(({ userId, token }) => ({
    userId, tokenHash: setupTokenHash(secret, token), batchId, expiresAt, createdAt: now,
  }))).onConflictDoUpdate({
    target: passwordSetupLinks.userId,
    set: {
      tokenHash: sql`excluded.token_hash`, batchId: sql`excluded.batch_id`, expiresAt: sql`excluded.expires_at`,
      usedAt: null, createdAt: sql`excluded.created_at`,
    },
  });
  return { urls: new Map(links.map(({ userId, token }) => [userId, setupPage + token])), expiresAt };
}
