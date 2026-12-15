import type { ScreenSearchParams } from "@/auth/screen";

/**
 * カーソル方式の一覧（API設計書 API-DEC-06）を、ページ送り（共通UI部品 `Pager`。docs/DESIGN.md §8.3）で表示するための URL の扱い。
 *
 * 一覧の取得はカーソル方式のまま変えず、何ページ目かと前のページのカーソルは画面側で URL に持つ。
 * - `cursor`：今のページのカーソル（API にそのまま渡す）。1ページ目にはない。
 * - `prev`：今のページの直前までのカーソルを、ページの順に `,` でつないだもの。2ページ目から残すが、URL の長さを抑えるため
 *   直近の `maxPreviousCursors` ページ分までにする（カーソルは1つ約100文字。すべて残すと約100ページ目で公開環境の
 *   URL の上限 14KB を超える）。「前へ」はこの最後のカーソルのページを開く。
 * - `page`：今のページ。`prev` を上限で切り詰めた後だけ付ける。付けないときは `prev` の数 + 2（`cursor` があるとき）。
 *   ただし `legacyCursorOnly` の一覧（お知らせ・イベント・通知の一覧）は2ページ目にも付ける。これらの一覧は、ページ送りを入れる前の
 *   「次の20件を表示」で、すべてのページの URL に `cursor` だけを渡していた。そのため `cursor` だけで `prev`・`page` のない URL は
 *   何ページ目か分からない位置（`page` が null）として開き、取得した続きを「最初のページへ」と「次へ」で読み進める（`Pager`）。
 *   ほかの一覧（Q&A・卒業生検索・自分のQ&A）は、`cursor` だけの URL を今までどおり2ページ目とする。
 * 切り詰めた後で `prev` を使い切ったページ（前のページのカーソルが分からないページ）では、「前へ」の代わりに
 * 「最初のページへ」を出す（`Pager`。docs/DESIGN.md §8.3）。
 * カーソルは署名付きのため、`prev` を書き換えても別の一覧の行は読めない（API が INVALID_CURSOR を返す）。
 */
export type CursorPosition = {
  /** 今のページのカーソル。1ページ目は undefined。 */
  cursor: string | undefined;
  /** 今のページの直前までのカーソル（直近の `maxPreviousCursors` ページ分まで）。 */
  previous: string[];
  /** 今のページ（1から）。ページ送りを入れる前の URL（`cursor` だけ）では分からないため null。 */
  page: number | null;
};

export const cursorParamNames = ["cursor", "prev", "page"] as const;

/** 一覧ごとの URL の扱い。`legacyCursorOnly`：`cursor` だけの URL を、何ページ目か分からない旧形式として扱う（お知らせ・イベント・通知の一覧）。 */
export type CursorPageOptions = { legacyCursorOnly?: boolean };

/** URL に残す前のページのカーソルの数の上限。20ページ分で約2KB。 */
export const maxPreviousCursors = 20;

const separator = ",";

/**
 * 画面のクエリーから、今のページの位置を取り出す。次のときは形式の誤りとする（`malformed`）。
 * 同名の複数指定、空のカーソルを含む `prev`、上限より多い `prev`、`cursor` のない `prev`・`page`、
 * 整数でない `page`、`prev` の数と合わない `page`（`prev` の数 + 2 より小さい）。
 */
export function readCursorPosition(
  searchParams: ScreenSearchParams, { legacyCursorOnly = false }: CursorPageOptions = {},
): { position: CursorPosition; malformed: boolean } {
  const cursorValue = searchParams.cursor;
  const prevValue = searchParams.prev;
  const pageValue = searchParams.page;
  let malformed = Array.isArray(cursorValue) || Array.isArray(prevValue) || Array.isArray(pageValue);
  const cursor = typeof cursorValue === "string" && cursorValue.trim() !== "" ? cursorValue : undefined;
  const previous = typeof prevValue === "string" && prevValue !== "" ? prevValue.split(separator) : [];
  if (previous.some((value) => value.trim() === "") || previous.length > maxPreviousCursors
    || (previous.length > 0 && !cursor)) malformed = true;
  const least = cursor ? previous.length + 2 : 1;
  let page: number | null = legacyCursorOnly && cursor && previous.length === 0 && (typeof pageValue !== "string" || pageValue === "")
    ? null : least;
  if (typeof pageValue === "string" && pageValue !== "") {
    const value = /^[1-9][0-9]{0,5}$/.test(pageValue) ? Number(pageValue) : Number.NaN;
    if (!cursor || !(value >= least)) malformed = true;
    else page = value;
  }
  return { position: { cursor, previous, page }, malformed };
}

/**
 * ページ送りのリンク先。`filters` は今の条件（カーソルを含まない）で、どのリンクにもそのまま付ける。
 * `nextCursor` は API が返した次のページのカーソル（なければ null）。
 */
export function cursorPageHrefs(
  path: string, filters: URLSearchParams, position: CursorPosition, nextCursor: string | null,
  { legacyCursorOnly = false }: CursorPageOptions = {},
) {
  /**
   * `target` ページの URL。`previous` は直近の上限の数までに切り詰め、切り詰めたときは `page` を付ける。
   * `legacyCursorOnly` の一覧は、`prev` がない2ページ目にも `page` を付けて旧形式と区別する。
   */
  const href = (target: number, cursor?: string, previous: string[] = []) => {
    const query = new URLSearchParams(filters);
    for (const name of cursorParamNames) query.delete(name);
    if (cursor && target > 1) {
      const kept = previous.slice(-maxPreviousCursors);
      query.set("cursor", cursor);
      if (kept.length) query.set("prev", kept.join(separator));
      if ((legacyCursorOnly && kept.length === 0) || target !== kept.length + 2) query.set("page", String(target));
    }
    return query.size ? `${path}?${query}` : path;
  };
  const { cursor, previous, page } = position;
  if (page === null) {
    // 何ページ目か分からない位置（ページ送りを入れる前の URL）。続きも同じ形（`cursor` だけ）で読み進める。
    const unknown = (next: string) => {
      const query = new URLSearchParams(filters);
      for (const name of cursorParamNames) query.delete(name);
      query.set("cursor", next);
      return `${path}?${query}`;
    };
    return { firstHref: href(1), currentHref: unknown(cursor!), prevHref: null, nextHref: nextCursor ? unknown(nextCursor) : null };
  }
  // 前のページのカーソルが残っていない（切り詰めた後で使い切った）ときは null。Pager が「最初のページへ」を出す。
  const prevHref = page <= 1 ? null
    : page === 2 ? href(1)
    : previous.length ? href(page - 1, previous.at(-1), previous.slice(0, -1))
    : null;
  return {
    firstHref: href(1),
    /** 今のページ。作成画面の「キャンセル」で戻る先などに使う。 */
    currentHref: href(page, cursor, previous),
    prevHref,
    nextHref: nextCursor ? href(page + 1, nextCursor, cursor ? [...previous, cursor] : []) : null,
  };
}
