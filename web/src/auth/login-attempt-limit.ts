import { and, eq, lte, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { rateLimit } from "@/db/auth-schema";
import { keyedDigest } from "./keyed-digest";
import { consumeFixedWindow, type CountedWindow } from "./rate-limit-storage";

/** 同じログインIDで失敗できる回数と時間窓（秒）。最初の失敗を起点に15分で解除する（TECH-08）。 */
export const loginAttemptLimit: { window: number; max: number } = { window: 15 * 60, max: 10 };

/** 送信元IPごとの記録（Better Auth が「IP|経路」の形で作る）と区別できるキー。 */
const keyPrefix = "login-id:";

/**
 * ログインIDごとの失敗回数の制限。パスワードでのログインと、パスワード変更時の現在のパスワードの確認で共有する。
 *
 * - 照合の前に `reserve` で1回分を確保し、成功したら `clear` で数え直す。同時に送られた試行でも上限を超えて照合しない。
 * - 発行していないログインIDも同じように数えるため、応答からIDの有無を判別できない。
 * - キーにはログインIDをサーバーの秘密値で変換した値を使う。誤って入力されたパスワードなどを、読める形で残さない。
 */
export function loginAttempts<TSchema extends Record<string, unknown>>(
  database: NodePgDatabase<TSchema>,
  secret: string,
  username: string,
  now: () => number = () => Date.now(),
) {
  const key = keyPrefix + keyedDigest(secret, "login-attempt", [username]);
  const windowMs = loginAttemptLimit.window * 1000;
  /** この試行で1回分を確保した記録。 */
  let reserved: CountedWindow | null = null;

  return {
    /** 1回分を確保する。上限に達していれば、解除までの秒数を返す（照合してはいけない）。確保できれば null。 */
    async reserve(): Promise<number | null> {
      const result = await consumeFixedWindow(database, key, loginAttemptLimit, now());
      if (!result.allowed) return result.retryAfter;
      reserved = result.counted;
      return null;
    },

    /**
     * この試行で確保した1回分だけを戻し、ほかの失敗は残す。確保した後に記録が作り直されたり、時間窓が変わったりしていれば何もしない。
     * 戻せなくても処理は済んでいるため止めない（1回多く数えたまま、15分で解除される）。
     */
    async release(): Promise<void> {
      if (!reserved) return;
      const counted = and(eq(rateLimit.id, reserved.id), eq(rateLimit.lastRequest, reserved.windowStart));
      reserved = null;
      try {
        // 上限を超えた値は拒否した試行の印で、照合した回数ではないため、上限に戻してから1回分を引く。
        await database.update(rateLimit).set({ count: sql`LEAST(${rateLimit.count}, ${loginAttemptLimit.max}) - 1` }).where(counted);
        // 次の失敗を新しい時間窓の起点にするため、0回の記録は残さない。
        await database.delete(rateLimit).where(and(counted, lte(rateLimit.count, 0)));
      } catch {
        console.error("ログインの失敗回数を戻せませんでした。");
      }
    },

    /** 回数を増やさずに、制限中なら解除までの秒数を返す。制限中でなければ null。 */
    async retryAfter(): Promise<number | null> {
      const [row] = await database.select({ count: rateLimit.count, windowStart: rateLimit.lastRequest })
        .from(rateLimit).where(eq(rateLimit.key, key));
      const remaining = row && row.count >= loginAttemptLimit.max ? row.windowStart + windowMs - now() : 0;
      return remaining > 0 ? Math.ceil(remaining / 1000) : null;
    },

    /** 照合に成功したら数え直す。消せなくても照合は済んでいるため、処理は止めない（15分で解除される）。 */
    async clear(): Promise<void> {
      try {
        await database.delete(rateLimit).where(eq(rateLimit.key, key));
      } catch {
        console.error("ログインの失敗回数を消去できませんでした。");
      }
    },
  };
}
