import { ApiError } from "@/api/response";
import { cursorPageHrefs, cursorParamNames, readCursorPosition } from "@/app/cursor-pages";
import type { ScreenSearchParams } from "@/auth/screen";

/*
 * 管理エリアの一覧（AD-04・AD-06）の URL の扱い。絞り込みの値（API の検索条件と同じ名前）とページの位置を分けて読む。
 * 以前は「次のページ」で `cursor` だけを渡していたため、その URL は何ページ目か分からない位置として開く（`cursor-pages`）。
 */

const pageOptions = { legacyCursorOnly: true } as const;

/**
 * 画面の URL を読む。`apiUrl` は一覧の検索条件の検査（`parseListQuery`）に渡す URL で、画面だけの値（`view`・`prev`・`page`）を除く。
 * 同名の複数指定やページの位置の形式の誤りは `BAD_REQUEST` にする。
 */
export function readAdminListUrl(path: string, params: ScreenSearchParams) {
  const { position, malformed } = readCursorPosition(params, pageOptions);
  const filters = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (Array.isArray(value)) throw new ApiError("BAD_REQUEST");
    if (value !== undefined && !(cursorParamNames as readonly string[]).includes(name)) filters.set(name, value);
  }
  if (malformed) throw new ApiError("BAD_REQUEST");
  const query = new URLSearchParams(filters);
  query.delete("view");
  if (position.cursor) query.set("cursor", position.cursor);
  return {
    apiUrl: new URL(`http://app${path}?${query}`),
    page: position.page,
    hrefs: (nextCursor: string | null) => cursorPageHrefs(path, filters, position, nextCursor, pageOptions),
  };
}

/**
 * 詳細から一覧へ戻る URL。一覧の絞り込みとページの位置を保つ。
 * 条件の形式が誤っているとき（URL を書き換えたとき）は `fallback` に戻す。
 */
export function adminListHref(path: string, params: ScreenSearchParams, fallback = path): string {
  try {
    return readAdminListUrl(path, params).hrefs(null).currentHref;
  } catch (error) {
    if (error instanceof ApiError) return fallback;
    throw error;
  }
}

/** 一覧の URL に、詳細を選ぶ値を加える。 */
export function detailHref(listHref: string, name: string, value: string): string {
  return `${listHref}${listHref.includes("?") ? "&" : "?"}${name}=${encodeURIComponent(value)}`;
}

export type AdminListUrl = ReturnType<typeof readAdminListUrl>;

/** 絞り込みの選択肢のうち、URL の値に当たるもの。当たらなければ既定値。結果を出せないときも絞り込みを使えるようにする。 */
export function selectedOption(params: ScreenSearchParams, name: string, options: readonly { value: string }[], fallback: string) {
  const value = params[name];
  return options.find((option) => option.value === value)?.value ?? fallback;
}
