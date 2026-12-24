import { hashPassword } from "better-auth/crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { parseArgs } from "node:util";
import { usernamePattern } from "../../src/admin/account-options";
import { account, passkey, session, user } from "../../src/db/auth-schema";
import { auditLogs } from "../../src/db/moderation-schema";
import { communityUsers, passwordSetupLinks } from "../../src/db/schema";
import { withAccountCredentials } from "../lib/account-credentials";

class ResetPasswordError extends Error {}

const targetNotFound = "再発行できる学校発行アカウントが見つかりません。";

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
    const [target] = await tx.select({ id: communityUsers.userId }).from(communityUsers)
      .where(and(
        inArray(communityUsers.userId, tx.select({ id: user.id }).from(user).where(eq(user.username, username))),
        eq(communityUsers.provisioningStatus, "ready"),
        eq(communityUsers.eligibilityStatus, "verified"),
      ))
      .for("update");
    // ここで対象がいなければ終わる。続けると、この後に同じログインIDが発行された場合に、その設定用リンクを消さずに再発行してしまう。
    // 以降は、ログインIDで探し直さず、ロックした利用者だけを対象にする。
    if (!target) throw new ResetPasswordError(targetNotFound);
    // 画面から発行した設定用リンクが残っていれば無効にする。ロックの順（利用者 → 設定用リンク → 認証情報）に合わせてここで消す。
    await tx.delete(passwordSetupLinks).where(eq(passwordSetupLinks.userId, target.id));
    // 同じ対象への再発行を直列化する。セッションの削除は、このロックの後に行う（同時に進むログインとの順序を決めるため。
    // src/auth/sign-in-check.ts）。
    const credentials = await tx.select({ id: account.id, password: account.password })
      .from(account)
      .where(and(eq(account.userId, target.id), eq(account.providerId, "credential")))
      .for("update");
    const [credential] = credentials;
    if (credentials.length !== 1 || !credential?.password) {
      throw new ResetPasswordError(targetNotFound);
    }

    // Better Authと同じハッシュを使い、資格情報とセッションをまとめて更新する。
    await tx.update(account).set({ password: await hashPassword(password) })
      .where(eq(account.id, credential.id));
    // 受け渡したパスワードのまま使い続けないよう、既定では次のログインで本人による変更を必須にする。
    // 版番号を増やし、先に開いていた画面からの再発行で、渡したばかりのパスワードを無効にしないようにする（API-US-08 は409になる）。
    await tx.update(communityUsers)
      .set({ passwordChangeRequired: !skipPasswordChange, version: sql`${communityUsers.version} + 1` })
      .where(eq(communityUsers.userId, target.id));
    // 画面からの再発行と同じく、登録済みのパスキーも使えなくする。セッションより先に消す（src/auth/sign-in-check.ts）。
    await tx.delete(passkey).where(eq(passkey.userId, target.id));
    await tx.delete(session).where(eq(session.userId, target.id));
    await tx.insert(auditLogs).values({
      systemAction: true,
      actionType: "account.password_reset",
      targetType: "user",
      targetId: target.id,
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
