import { verifyPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { account, session } from "@/db/auth-schema";

export function credentialOf(userId: string) {
  return and(eq(account.userId, userId), eq(account.providerId, "credential"));
}

/**
 * ログインで発行したセッションを、応答を返す前に確かめる。入力されたパスワードが現在のものでなければ、セッションを消して false を返す。
 *
 * Better Auth の照合とセッションの発行は別々に確定するため、その間にパスワードの変更・再発行が確定すると、
 * 「ほかのセッションの削除」の後に、古いパスワードのセッションができる。発行した後に認証情報の行をロックして読み直すと、
 * どの順でも古いパスワードのセッションは残らない。
 *
 * - 変更・再発行が先にロックしていれば、確定を待って新しいパスワードを読むため、ここで消す。
 * - こちらが先に読めば、セッションは確定済みのため、後から進む変更・再発行が消す。
 *
 * 変更・再発行は、認証情報の行をロックした後にセッションを削除すること（この順を変えると成り立たない）。
 */
export async function keepSessionOfCurrentPassword<TSchema extends Record<string, unknown>>(
  database: NodePgDatabase<TSchema>,
  issued: { sessionId: string; userId: string; password: string },
): Promise<boolean> {
  const [credential] = await database.select({ password: account.password }).from(account)
    .where(credentialOf(issued.userId)).for("share");
  if (credential?.password && await verifyPassword({ hash: credential.password, password: issued.password })) return true;
  await database.delete(session).where(eq(session.id, issued.sessionId));
  return false;
}
