import type { ScreenSearchParams } from "@/auth/screen";

/**
 * カーソル方式の一覧（API設計書 API-DEC-06）を、ページ送り（共通UI部品 `Pager`。docs/DESIGN.md §8.3）で表示するための URL の扱い。
 *
 * 一覧の取得はカーソル方式のまま変えず、何ページ目かと前のページのカーソルは画面側で URL に持つ。
 * - `cursor`：今のページのカーソル（API にそのまま渡す）。1ページ目にはない。
 * - `prev`：2ページ目から今のページの1つ前までのカーソルを、ページの順に `,` でつないだもの。
 *   「前へ」はこの最後のカーソルのページを開く。今が何ページ目かは、この数から決める（`cursor` があれば `prev` の数 + 2）。
 * カーソルは署名付きのため、`prev` を書き換えても別の一覧の行は読めない（API が INVALID_CURSOR を返す）。
 */
export type CursorPosition = {
  /** 今のページのカーソル。1ページ目は undefined。 */
  cursor: string | undefined;
  /** 2ページ目から今のページの1つ前までのカーソル。 */
  previous: string[];
  /** 今のページ（1から）。 */
  page: number;
};

export const cursorParamNames = ["cursor", "prev"] as const;

const separator = ",";

/**
 * 画面のクエリーから、今のページの位置を取り出す。次のときは形式の誤りとする（`malformed`）。
 * 同名の複数指定、空のカーソルを含む `prev`、`cursor` のない `prev`。
 */
export function readCursorPosition(searchParams: ScreenSearchParams): { position: CursorPosition; malformed: boolean } {
  const cursorValue = searchParams.cursor;
  const prevValue = searchParams.prev;
  let malformed = Array.isArray(cursorValue) || Array.isArray(prevValue);
  const cursor = typeof cursorValue === "string" && cursorValue.trim() !== "" ? cursorValue : undefined;
  const previous = typeof prevValue === "string" && prevValue !== "" ? prevValue.split(separator) : [];
  if (previous.some((value) => value.trim() === "") || (previous.length > 0 && !cursor)) malformed = true;
  return { position: { cursor, previous, page: cursor ? previous.length + 2 : 1 }, malformed };
}

/**
 * ページ送りのリンク先。`filters` は今の条件（カーソルを含まない）で、どのリンクにもそのまま付ける。
 * `nextCursor` は API が返した次のページのカーソル（なければ null）。
 */
export function cursorPageHrefs(path: string, filters: URLSearchParams, position: CursorPosition, nextCursor: string | null) {
  const href = (cursor?: string, previous: string[] = []) => {
    const query = new URLSearchParams(filters);
    for (const name of cursorParamNames) query.delete(name);
    if (cursor) {
      query.set("cursor", cursor);
      if (previous.length) query.set("prev", previous.join(separator));
    }
    return query.size ? `${path}?${query}` : path;
  };
  const { cursor, previous, page } = position;
  return {
    firstHref: href(),
    /** 今のページ。作成画面の「キャンセル」で戻る先などに使う。 */
    currentHref: href(cursor, previous),
    prevHref: page <= 1 ? null : page === 2 ? href() : href(previous.at(-1), previous.slice(0, -1)),
    nextHref: nextCursor ? href(nextCursor, cursor ? [...previous, cursor] : []) : null,
  };
}
