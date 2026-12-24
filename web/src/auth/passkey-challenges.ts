import { lt } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { verification } from "@/db/auth-schema";

/**
 * 期限の切れたチャレンジを消す。端末の操作を途中でやめると使われずに残り、固定版のSDKはパスキーの経路では消さないため、
 * 新しいチャレンジを作る前に呼ぶ。消せなくても、期限はSDKが使うときに確かめるため、処理は止めない。
 */
export async function deleteExpiredChallenges<TSchema extends Record<string, unknown>>(
  database: NodePgDatabase<TSchema>,
): Promise<void> {
  try {
    await database.delete(verification).where(lt(verification.expiresAt, new Date()));
  } catch {
    console.error("期限の切れたパスキーのチャレンジを削除できませんでした。");
  }
}
