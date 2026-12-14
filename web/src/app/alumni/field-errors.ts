import { readCursorPosition } from "@/app/cursor-pages";
import type { ScreenSearchParams } from "@/auth/screen";
import { alumniFilters } from "@/profile/public-profile";

export const alumniFilterNames = ["q", "department", "entryYear", "graduationYear"] as const;
export type AlumniFilterName = (typeof alumniFilterNames)[number];
export type AlumniFilterValues = Partial<Record<AlumniFilterName, string>>;
export type AlumniFieldErrors = Partial<Record<AlumniFilterName, string>>;

const labels: Record<AlumniFilterName, string> = {
  q: "キーワード", department: "学科", entryYear: "入学年度", graduationYear: "卒業年度",
};

function messageFor(name: AlumniFilterName, value: string): string {
  if (name === "entryYear" || name === "graduationYear") return `${labels[name]}は4桁の半角数字で入力してください。`;
  return [...value.trim()].length > 100
    ? `${labels[name]}は100文字以内で入力してください。`
    : `${labels[name]}に使えない文字が含まれています。`;
}

/**
 * 卒業生検索の条件のうち、修正が必要な欄と案内。判定には API と同じ検証（`alumniFilters`）を使う。
 * 空欄は条件の指定なしとして扱う。
 */
export function alumniFieldErrors(values: AlumniFilterValues): AlumniFieldErrors {
  const errors: AlumniFieldErrors = {};
  for (const name of alumniFilterNames) {
    const value = values[name] ?? "";
    if (value.trim() !== "" && !alumniFilters[name].safeParse(value).success) errors[name] = messageFor(name, value);
  }
  return errors;
}

/**
 * 画面のクエリーから、検索条件（空欄は指定なし）とページの位置を取り出す。
 * - `filters`：URL に入れる条件（カーソルを含まない）。
 * - `query`：検索に渡す条件とカーソル。
 * 同名の複数指定と、ページの位置の形式の誤りは `malformed` とする。
 */
export function readAlumniParams(searchParams: ScreenSearchParams) {
  const values: AlumniFilterValues = {};
  const filters = new URLSearchParams();
  let malformed = false;
  for (const name of alumniFilterNames) {
    const raw = searchParams[name];
    if (Array.isArray(raw)) malformed = true;
    const value = typeof raw === "string" ? raw : "";
    values[name] = value;
    if (value.trim() !== "") filters.set(name, value);
  }
  const { position, malformed: malformedPosition } = readCursorPosition(searchParams);
  const query = new URLSearchParams(filters);
  if (position.cursor) query.set("cursor", position.cursor);
  return { values, filters, query, position, malformed: malformed || malformedPosition };
}
