/**
 * パスワードの条件のうち、画面とサーバーの両方で使うもの（技術構成・認証方式決定書 §4）。
 * 画面から読み込むため、DBやサーバー専用の処理を含めない。
 */

export const passwordMinLength = 12;
export const passwordMaxLength = 128;

/** 新しいパスワードの欄に常に示す条件（docs/DESIGN.md §9.24）。 */
export const newPasswordHint =
  "12〜128文字。ログインIDを含むもの、よく使われるもの、今と同じものは使えません。";

/** 設定用リンクで初めて決めるときの条件（docs/DESIGN.md §9.25）。今のパスワードはだれも知らない乱数のため、比べない。 */
export const setupPasswordHint = "12〜128文字。ログインIDを含むもの、よく使われるものは使えません。";

/** 文字数の過不足。認証ライブラリと同じく UTF-16 単位（`String#length`）で数える。Zod の min・max はコードポイントで数えるため使わない。 */
export function passwordLengthError(password: string): "too_short" | "too_long" | null {
  if (password.length < passwordMinLength) return "too_short";
  if (password.length > passwordMaxLength) return "too_long";
  return null;
}

/**
 * 照合用の形。認証ライブラリはハッシュの計算の前に NFKC へ正規化するため、全角と半角の違いは同じパスワードになる。
 * 条件の照合も同じ形で行い、大文字・小文字を区別しない。
 */
function comparable(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

export function containsUsername(password: string, username: string): boolean {
  return comparable(password).includes(comparable(username));
}

/** 認証ライブラリが同じパスワードとして扱うか（大文字・小文字は区別する）。 */
export function isSamePassword(left: string, right: string): boolean {
  return left.normalize("NFKC") === right.normalize("NFKC");
}

export { comparable as comparablePassword };

export type NewPasswordErrorCode = "too_short" | "too_long" | "contains_username" | "too_common" | "same_as_current";
export type CurrentPasswordErrorCode = "required" | "incorrect";

/** 項目のエラーの文言。入力された値を含めない。 */
export const newPasswordErrors: Readonly<Record<NewPasswordErrorCode, string>> = {
  too_short: "新しいパスワードは12文字以上で入力してください。",
  too_long: "新しいパスワードは128文字以内で入力してください。",
  contains_username: "ログインIDを含むパスワードは使えません。",
  too_common: "よく使われるパスワードのため使えません。別のパスワードを入力してください。",
  same_as_current: "今と同じパスワードは使えません。別のパスワードを入力してください。",
};
export const currentPasswordErrors: Readonly<Record<CurrentPasswordErrorCode, string>> = {
  required: "現在のパスワードを入力してください。",
  incorrect: "現在のパスワードが違います。",
};
