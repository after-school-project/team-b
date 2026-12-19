import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { channelAliases } from "@/db/content-schema";

type Writer = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, "select" | "insert">;

/** 生成し直す上限。記号は16進4桁（65,536通り）で、通常は1回目で決まる。 */
const maxAttempts = 64;

/** 暗号論的な乱数で、英小文字の16進4桁の記号を作る。利用者IDや時刻から計算しない（DB・ER設計書 4.1節）。 */
function randomAlias(): string {
  return randomInt(0, 0x10000).toString(16).padStart(4, "0");
}

/** 利用者がこのチャンネルで確保済みの記号。未確保なら null。 */
export async function findAlias(reader: Pick<Writer, "select">, channelId: string, userId: string): Promise<string | null> {
  const [row] = await reader.select({ alias: channelAliases.alias }).from(channelAliases)
    .where(and(eq(channelAliases.channelId, channelId), eq(channelAliases.userId, userId)));
  return row?.alias ?? null;
}

/**
 * 利用者のこのチャンネルでの記号を返す。初めてなら生成して保存する。
 * 同じチャンネルの他の人の記号、または同じ人の別のチャンネルの記号と重なったら（UNIQUE 制約）生成し直す。
 * 呼び出し側は、利用者行とチャンネル行をロックしておく（同じ人・同じチャンネルの確保を直列化する）。
 */
export async function ensureAlias(tx: Writer, channelId: string, userId: string, at: Date): Promise<string> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const existing = await findAlias(tx, channelId, userId);
    if (existing) return existing;
    await tx.insert(channelAliases).values({ channelId, userId, alias: randomAlias(), createdAt: at }).onConflictDoNothing();
  }
  throw new Error("匿名の記号を生成できませんでした。");
}
