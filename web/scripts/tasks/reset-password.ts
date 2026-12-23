import { hashPassword } from "better-auth/crypto";
import { and, eq, inArray } from "drizzle-orm";
import { parseArgs } from "node:util";
import { usernamePattern } from "../../src/admin/account-options";
import { account, session, user } from "../../src/db/auth-schema";
import { auditLogs } from "../../src/db/moderation-schema";
import { communityUsers, passwordSetupLinks } from "../../src/db/schema";
import { withAccountCredentials } from "../lib/account-credentials";

class ResetPasswordError extends Error {}

async function main() {
  const { values } = parseArgs({
    options: {
      username: { type: "string" },
      output: { type: "string" },
      "skip-password-change": { type: "boolean", default: false },
    },
  });
  const { username, output, "skip-password-change": skipPasswordChange } = values;
  if (!username || !usernamePattern.test(username) || !output) {
    throw new ResetPasswordError(
      "使い方: npm run account:reset-password -- --username <ログインID> --output <新規の受渡用JSON> [--skip-password-change]",
    );
  }

  await withAccountCredentials(username, output, async (tx, password) => {
    // 本人のパスワード変更（API-COM-03）と同じ順（利用者の行 → 認証情報の行）でロックし、互いに待ち合って止まるのを防ぐ。
    await tx.select({ id: communityUsers.userId }).from(communityUsers)
      .where(inArray(communityUsers.userId, tx.select({ id: user.id }).from(user).where(eq(user.username, username))))
      .for("update");
    // 画面から発行した設定用リンクが残っていれば無効にする。ロックの順（利用者 → 設定用リンク → 認証情報）に合わせてここで消す。
    await tx.delete(passwordSetupLinks).where(inArray(passwordSetupLinks.userId,
      tx.select({ id: user.id }).from(user).where(eq(user.username, username))));
    // 同じ対象への再発行を直列化する。セッションの削除は、このロックの後に行う（同時に進むログインとの順序を決めるため。
    // src/auth/sign-in-check.ts）。
    const credentials = await tx.select({ id: account.id, userId: account.userId, password: account.password })
      .from(account)
      .innerJoin(user, eq(user.id, account.userId))
      .innerJoin(communityUsers, eq(communityUsers.userId, user.id))
      .where(and(
        eq(user.username, username),
        eq(account.providerId, "credential"),
        eq(communityUsers.provisioningStatus, "ready"),
        eq(communityUsers.eligibilityStatus, "verified"),
      ))
      .for("update", { of: account });
    const [credential] = credentials;
    if (credentials.length !== 1 || !credential?.password) {
      throw new ResetPasswordError("再発行できる学校発行アカウントが見つかりません。");
    }

    // Better Authと同じハッシュを使い、資格情報とセッションをまとめて更新する。
    await tx.update(account).set({ password: await hashPassword(password) })
      .where(eq(account.id, credential.id));
    // 受け渡したパスワードのまま使い続けないよう、既定では次のログインで本人による変更を必須にする。
    await tx.update(communityUsers).set({ passwordChangeRequired: !skipPasswordChange })
      .where(eq(communityUsers.userId, credential.userId));
    await tx.delete(session).where(eq(session.userId, credential.userId));
    await tx.insert(auditLogs).values({
      systemAction: true,
      actionType: "account.password_reset",
      targetType: "user",
      targetId: credential.userId,
    });
  });
  console.info("パスワードを再発行しました。指定した受渡用ファイルを確認してください。");
}

main().catch((error: unknown) => {
  console.error(error instanceof ResetPasswordError
    ? error.message
    : "パスワードを再発行できませんでした。入力・接続設定・受渡用ファイルの出力先を確認してください。");
  process.exitCode = 1;
});
