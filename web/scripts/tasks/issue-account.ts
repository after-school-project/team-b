import { hashPassword } from "better-auth/crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import { usernamePattern } from "../../src/admin/account-options";
import { provisionAccounts, UsernameTakenError } from "../../src/auth/account-provisioning";
import { auditLogs } from "../../src/db/moderation-schema";
import { withAccountCredentials } from "../lib/account-credentials";

const nonBlank = z.string().trim().min(1);
const issuanceInput = z.strictObject({
  username: z.string().regex(usernamePattern),
  displayName: nonBlank.refine((value) =>
    value.isWellFormed() && !/[\0\r\n\u2028\u2029]/.test(value) && [...value].length <= 50),
  baseRole: z.enum(["student", "alumni", "staff"]),
  schoolManager: z.boolean(),
  appManager: z.boolean(),
  isGraduating: z.boolean().default(false),
  schoolVerified: z.literal(true),
  privateRealName: nonBlank,
  schoolReference: nonBlank,
  verificationNote: nonBlank.optional(),
  department: nonBlank.optional(),
  entryYear: z.int().min(1).max(9999).optional(),
  graduationYear: z.int().min(1).max(9999).optional(),
}).refine(({ schoolManager, baseRole }) => !schoolManager || baseRole === "staff")
  .refine(({ isGraduating, baseRole }) => !isGraduating || baseRole === "student")
  .refine(({ entryYear, graduationYear }) =>
    entryYear === undefined || graduationYear === undefined || entryYear <= graduationYear);

class IssueAccountError extends Error {}

async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: "string" },
      output: { type: "string" },
      "skip-password-change": { type: "boolean", default: false },
    },
  });
  // 受け渡したパスワードのまま使い続けないよう、既定では最初のログインで本人による変更を必須にする。
  const passwordChangeRequired = !values["skip-password-change"];
  if (!values.input || !values.output) {
    throw new IssueAccountError("使い方: npm run account:issue -- --input <発行情報JSON> --output <新規の受渡用JSON> [--skip-password-change]");
  }
  const outputPath = values.output;
  const input = issuanceInput.safeParse(JSON.parse(await readFile(values.input, "utf8")));
  if (!input.success) {
    throw new IssueAccountError(
      "発行情報の形式、表示名（前後の空白を除いて1〜50文字・改行不可）、所属と管理権限、学校確認の有無を確認してください。",
    );
  }
  const { username } = input.data;
  await withAccountCredentials(username, outputPath, async (tx, password) => {
    const passwordHash = await hashPassword(password);
    const userIds = await provisionAccounts(tx, [input.data], { passwordHash, passwordChangeRequired, now: new Date() })
      .catch((error: unknown) => {
        if (error instanceof UsernameTakenError) throw new IssueAccountError("このログインIDは発行済み、または使用中です。");
        throw error;
      });
    await tx.insert(auditLogs).values({
      systemAction: true,
      actionType: "account.issued",
      targetType: "user",
      targetId: userIds.get(username)!,
    });
  });
  console.info("アカウントを発行しました。指定した受渡用ファイルを確認してください。");
}

main().catch((error: unknown) => {
  console.error(error instanceof IssueAccountError
    ? error.message
    : "アカウントを発行できませんでした。入力・接続設定・受渡用ファイルの出力先を確認してください。");
  process.exitCode = 1;
});
