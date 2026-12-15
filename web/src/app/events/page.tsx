import type { Metadata } from "next";
import Link from "next/link";
import { ApiError, type PageInfo } from "@/api/response";
import { cursorPageHrefs, readCursorPosition } from "@/app/cursor-pages";
import listStyles from "@/app/notices/notices.module.css";
import { ResultsFocus } from "@/app/results-focus";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { PlusIcon } from "@/components/icons/Icons";
import { buttonClassName, PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { listEvents, parseEventQuery, type EventListItem } from "@/events/event-list";
import { EventSectionNav } from "./event-parts";
import { EventResults, eventResultsId } from "./event-results";
import { eventKeywordId, EventSearchForm } from "./event-search-form";

export const metadata: Metadata = { title: "イベント" };

type SearchResult =
  | { kind: "ok"; items: EventListItem[]; page: PageInfo }
  | { kind: "invalid"; message: string; cursorExpired?: true }
  /** キーワードの修正が必要。案内は検索フォームに表示する。 */
  | { kind: "keyword"; message: string };

/** 結果を出せないときの案内の ID。ページ送りの後のフォーカス先。 */
const resultErrorId = "event-results-error";

/** 一覧の条件（ページの位置を除く）。値は置き換える前の画面と同じく、そのまま一覧の検証（parseEventQuery）へ渡す。 */
const filterNames = ["q", "state", "sort", "limit"] as const;

/**
 * EV-01 イベント一覧・検索（docs/DESIGN.md §9.12）。公開中のイベントを、開催予定・終了・中止を含めて並べる。
 * 検索はキーワード（q）、絞り込みは開催状態（state）、並び順（sort）。一覧の取得はカーソル方式のまま、何ページ目かと
 * 前のページのカーソルを URL に持ってページ送りを出す（`cursor-pages`）。ページ送りを入れる前の「次の20件を表示」は
 * どのページの URL にも `cursor` だけを渡していたため、`cursor` だけの URL は何ページ目か分からない位置として開く。
 */
export default async function EventsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const raw = await searchParams;
  const { viewer, shell } = await requireAppScreen("/events", raw);
  const { position, malformed } = readCursorPosition(raw, { legacyCursorOnly: true });
  const filters = new URLSearchParams();
  for (const name of filterNames) {
    const value = raw[name];
    if (Array.isArray(value)) value.forEach((part) => filters.append(name, part));
    else if (typeof value === "string" && (name !== "q" || value.trim())) filters.set(name, value);
  }
  const q = filters.get("q") ?? "";
  const state = filters.get("state") ?? "all";
  const sort = filters.get("sort") ?? "created_desc";
  const query = new URLSearchParams(filters);
  if (position.cursor) query.set("cursor", position.cursor);

  let result: SearchResult;
  if (malformed) {
    result = { kind: "invalid", message: "検索条件を確認してください。" };
  } else if ([...q.trim()].length > 100) {
    result = { kind: "keyword", message: "キーワードは100文字以内で入力してください。" };
  } else {
    try {
      const parsed = parseEventQuery(new URL(`http://app/events?${query}`));
      const referenceTime = new Date();
      const { data, page } = await readForScreen((db) => db.transaction((tx) => listEvents(tx, viewer, parsed, referenceTime), {
        isolationLevel: "repeatable read", accessMode: "read only",
      }));
      result = { kind: "ok", items: data.items, page };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      result = error.code === "INVALID_CURSOR"
        ? { kind: "invalid", message: "イベントの続きを表示できませんでした。", cursorExpired: true }
        : { kind: "invalid", message: "検索条件を確認してください。" };
    }
  }

  const hrefs = cursorPageHrefs("/events", filters, position, result.kind === "ok" ? result.page.nextCursor : null,
    { legacyCursorOnly: true });
  const filtered = Boolean(q.trim()) || state !== "all";
  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="EVENTS" even title="イベント" description="学校・在校生・卒業生が開くイベントを探せます。"
        actions={viewer.profileState === "public" ? (
          <Link className={buttonClassName({ pill: true })} href="/events/new">
            <PlusIcon size={18} />
            イベントを作成
          </Link>
        ) : null} />

      <div className={listStyles.page}>
        <EventSectionNav current="public" />
        {/* 適用中の条件が変わる画面内の遷移（共通ナビなど）では、未送信の入力を残さず入力欄を作り直す。 */}
        <EventSearchForm key={hrefs.firstHref} q={q} state={state} sort={sort}
          keywordError={result.kind === "keyword" ? result.message : undefined}
          showClear={filtered || sort !== "created_desc" || Boolean(position.cursor) || result.kind !== "ok"} />
        {result.kind === "invalid" ? (
          <div id={resultErrorId} className={listStyles.error} role="alert" tabIndex={-1}>
            <p>{result.message}</p>
            {result.cursorExpired ? <Link href={hrefs.firstHref}>最初のページを表示</Link> : null}
          </div>
        ) : null}
        {result.kind === "ok" ? (
          <EventResults items={result.items} page={result.page} filtered={filtered} pageNumber={position.page}
            listSearch={hrefs.currentHref.split("?")[1] ?? ""}
            firstPageHref={hrefs.firstHref} prevPageHref={hrefs.prevHref} nextPageHref={hrefs.nextHref} />
        ) : null}
      </div>
      {/* サーバーで描画するたびに作り直し、検索・ページ送りの後なら結果の見出しなどへフォーカスを移す。 */}
      <ResultsFocus key={crypto.randomUUID()}
        targetId={result.kind === "keyword" ? eventKeywordId : result.kind === "invalid" ? resultErrorId : eventResultsId} />
    </AppShell>
  );
}
