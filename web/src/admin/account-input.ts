import { z } from "zod";
import { confirmed, displayName, expectedVersion, title, uuid } from "@/api/request";
import {
  accountYearRanges, departments, isDepartment, maxAccountsPerBatch, usernamePattern, type YearRange,
} from "./account-options";

/** API-US-07〜09 の入力（API設計書 §20）。誤りは最初の1件で止めず、該当する行と項目をまとめて返す。 */

function fieldError(code: string, message: string) {
  return { params: { fieldError: { code, message } } };
}

const username = z.string().refine((value) => usernamePattern.test(value),
  fieldError("invalid", "ログインIDは小文字の英数字とアンダースコアの3〜30文字で入力してください。"));

function yearIn(label: string, range: () => YearRange) {
  return z.int().superRefine((value, context) => {
    const { min, max } = range();
    if (value < min || value > max) {
      context.addIssue({ code: "custom", ...fieldError("out_of_range", `${label}は${min}〜${max}年度から選んでください。`) });
    }
  }).nullable();
}

const accountEntry = z.strictObject({
  username,
  displayName,
  baseRole: z.enum(["student", "alumni", "staff"]),
  isGraduating: z.boolean(),
  privateRealName: title,
  schoolReference: title,
  department: z.string().refine(isDepartment,
    fieldError("invalid", `学科は${departments.map((name) => `「${name}」`).join("か")}から選んでください。`)).nullable(),
  // 年度の範囲は、受け取った時点の日付で判定する。
  entryYear: yearIn("入学年度", () => accountYearRanges(new Date()).entryYear),
  graduationYear: yearIn("卒業年度", () => accountYearRanges(new Date()).graduationYear),
}).superRefine((entry, context) => {
  if (entry.isGraduating === true && entry.baseRole !== "student") {
    context.addIssue({ code: "custom", path: ["isGraduating"],
      ...fieldError("not_student", "卒業予定にできるのは在校生だけです。") });
  }
  if (typeof entry.entryYear === "number" && typeof entry.graduationYear === "number" && entry.entryYear > entry.graduationYear) {
    context.addIssue({ code: "custom", path: ["graduationYear"],
      ...fieldError("before_entry", "卒業年度は入学年度以降を選んでください。") });
  }
}, { when: ({ value }) => isRecord(value) });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** 同じ要求の中で2回目以降に現れたログインIDの位置。 */
function duplicateIndexes(usernames: readonly unknown[]): number[] {
  const seen = new Set<string>();
  return usernames.flatMap((value, index) => {
    if (typeof value !== "string") return [];
    if (seen.has(value)) return [index];
    seen.add(value);
    return [];
  });
}

const duplicate = fieldError("duplicate", "同じログインIDが重複しています。");

// `when` を指定し、ほかの行や項目に誤りがあっても重複を同時に返す。
export const accountIssueSchema = z.strictObject({
  accounts: z.array(accountEntry).min(1).max(maxAccountsPerBatch).superRefine((accounts, context) => {
    for (const index of duplicateIndexes(accounts.map((entry) => entry?.username))) {
      context.addIssue({ code: "custom", path: [index, "username"], ...duplicate });
    }
  }, { when: ({ value }) => Array.isArray(value) }),
  schoolVerified: z.literal(true),
  confirmed,
});
export type AccountIssue = z.infer<typeof accountIssueSchema>;

export const passwordResetSchema = z.strictObject({ expectedVersion, confirmed });
export type PasswordReset = z.infer<typeof passwordResetSchema>;

export const passwordResetBatchSchema = z.strictObject({
  batchId: uuid,
  usernames: z.array(username).min(1).max(maxAccountsPerBatch).superRefine((usernames, context) => {
    for (const index of duplicateIndexes(usernames)) context.addIssue({ code: "custom", path: [index], ...duplicate });
  }, { when: ({ value }) => Array.isArray(value) }),
  confirmed,
});
export type PasswordResetBatch = z.infer<typeof passwordResetBatchSchema>;
