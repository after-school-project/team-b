/**
 * アカウント発行の選択肢と入力の範囲（API設計書 §20）。
 * 画面の選択肢・CSVの確認・サーバーの検証で共通に使う。画面から読み込むため、DBやサーバー専用の処理を含めない。
 */

export const usernamePattern = /^[a-z0-9_]{3,30}$/;

export const departments = ["高度専門士情報科", "情報技術科"] as const;
export type Department = (typeof departments)[number];

export function isDepartment(value: string): value is Department {
  return (departments as readonly string[]).includes(value);
}

/** 1回で発行・再発行できる人数。 */
export const maxAccountsPerBatch = 100;

const firstEntryYear = 2023;
const firstGraduationYear = 2024;
const japanOffsetMs = 9 * 60 * 60 * 1000;

/** 日本時間の4月始まりの年度。サーバーと端末のタイムゾーンに左右されないよう、UTCから計算する。 */
export function academicYear(date: Date): number {
  const japan = new Date(date.getTime() + japanOffsetMs);
  return japan.getUTCMonth() < 3 ? japan.getUTCFullYear() - 1 : japan.getUTCFullYear();
}

export type YearRange = { min: number; max: number };

/** 選べる年度の範囲。入学は来年度まで、卒業は4年度先まで。年度が変わると自動で1つ増える。 */
export function accountYearRanges(now: Date): { entryYear: YearRange; graduationYear: YearRange } {
  const current = academicYear(now);
  return {
    entryYear: { min: firstEntryYear, max: current + 1 },
    graduationYear: { min: firstGraduationYear, max: current + 4 },
  };
}
