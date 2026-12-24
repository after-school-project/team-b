import { usernamePattern, type Department, type YearRange } from "./account-options";

/**
 * アカウント発行の入力の確認のうち、画面の「1人ずつ」とCSVで共通のもの（画面遷移・状態遷移設計書 §3）。
 * サーバーも同じ条件（`account-input.ts`）を確認する。画面から読み込むため、DBやサーバー専用の処理を含めない。
 */

export type BaseRole = "student" | "alumni" | "staff";

/** 発行する1人分（API-US-07 の `accounts` の要素）。 */
export type AccountEntry = {
  username: string;
  displayName: string;
  baseRole: BaseRole;
  isGraduating: boolean;
  privateRealName: string;
  schoolReference: string;
  department: Department | null;
  entryYear: number | null;
  graduationYear: number | null;
};
export type AccountField = keyof AccountEntry;

/** 項目の名前。CSVの見出しと、画面の誤りの表でも同じ名前を使う。 */
export const accountFieldLabels: Readonly<Record<AccountField, string>> = {
  username: "ログインID",
  displayName: "表示名",
  baseRole: "所属",
  isGraduating: "卒業予定",
  privateRealName: "実名",
  schoolReference: "学校の照会情報",
  department: "学科",
  entryYear: "入学年度",
  graduationYear: "卒業年度",
};

export type YearRanges = { entryYear: YearRange; graduationYear: YearRange };

export const textLimits = { displayName: 50, privateRealName: 100, schoolReference: 100 } as const;

/** 前後の空白を除いた値の誤り。空欄は呼び出し側で案内する。文字数はサーバーと同じくコードポイントで数える。 */
export function textError(value: string, maxLength: number): string | null {
  if ([...value].length > maxLength) return `${maxLength}文字以内で入力してください。`;
  if (/[\r\n\u2028\u2029]/.test(value)) return "改行を取り除いてください。";
  if (value.includes("\0") || !value.isWellFormed()) return "使えない文字が含まれています。入力し直してください。";
  return null;
}

export function usernameError(value: string): string | null {
  if (usernamePattern.test(value)) return null;
  return /[A-Z]/.test(value)
    ? "大文字は使えません。小文字の英数字と_で入力してください。"
    : "小文字の英数字と_で、3〜30文字で入力してください。";
}

/** 「1人ずつ」の入力欄の値。選択肢は、未設定を空文字で表す。 */
export type AccountFormValues = Record<Exclude<AccountField, "isGraduating" | "baseRole">, string> & {
  baseRole: BaseRole | "";
  isGraduating: boolean;
};
export type AccountFormErrors = Partial<Record<AccountField, string>>;

export const emptyAccountForm: AccountFormValues = {
  username: "", displayName: "", baseRole: "", isGraduating: false, privateRealName: "", schoolReference: "",
  department: "", entryYear: "", graduationYear: "",
};

/** 入力欄の値を確認し、誤りがなければ送信する形にする。 */
export function readAccountForm(values: AccountFormValues): { entry: AccountEntry } | { errors: AccountFormErrors } {
  const errors: AccountFormErrors = {};
  const username = values.username.trim();
  const invalidUsername = username ? usernameError(username) : "ログインIDを入力してください。";
  if (invalidUsername) errors.username = invalidUsername;

  const texts = { displayName: "", privateRealName: "", schoolReference: "" };
  for (const field of ["displayName", "privateRealName", "schoolReference"] as const) {
    texts[field] = values[field].trim();
    const error = texts[field] ? textError(texts[field], textLimits[field]) : `${accountFieldLabels[field]}を入力してください。`;
    if (error) errors[field] = error;
  }
  const { baseRole } = values;
  if (!baseRole) errors.baseRole = "所属を選んでください。";
  const entryYear = values.entryYear ? Number(values.entryYear) : null;
  const graduationYear = values.graduationYear ? Number(values.graduationYear) : null;
  if (entryYear !== null && graduationYear !== null && entryYear > graduationYear) {
    errors.graduationYear = "入学年度以降の年度を選んでください。";
  }
  if (!baseRole || Object.keys(errors).length > 0) return { errors };
  return {
    entry: {
      username, ...texts, baseRole, isGraduating: baseRole === "student" && values.isGraduating,
      department: (values.department || null) as Department | null, entryYear, graduationYear,
    },
  };
}
