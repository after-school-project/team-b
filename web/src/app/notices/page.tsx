import type { Metadata } from "next";
import Link from "next/link";
import { ApiError, type PageInfo } from "@/api/response";
import { cursorPageHrefs, cursorParamNames, readCursorPosition } from "@/app/cursor-pages";
import { ResultsFocus } from "@/app/results-focus";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { PlusIcon } from "@/components/icons/Icons";
import { buttonClassName, PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { parsePublicNoticeQuery, publicNoticeFilters, searchNotices, type NoticeListItem } from "@/notices/notices";
import { NoticeResults, noticeResultsId, NoticeSectionNav } from "./components";
import { noticeKeywordId, NoticeSearchForm } from "./notice-search-form";
import styles from "./notices.module.css";

export const metadata: Metadata = { title: "お知らせ" };

type SearchResult =
  | { kind: "ok"; items: NoticeListItem[]; page: PageInfo }
  | { kind: "invalid"; message: string; cursorExpired?: true }
  /** キーワードの修正が必要。案内は検索フォームに表示する。 */
  | { kind: "keyword"; message: string };

/** 結果を出せないときの案内の ID。ページ送りの後のフォーカス先。 */
const resultErrorId = "notice-results-error";

/**
 * NO-01 お知らせ一覧・検索（docs/DESIGN.md §9.11）。学校公式と卒業生の公開版だけを、初回公開日の新しい順に並べる。
 * 検索はキーワード（q）だけ。一覧の取得はカーソル方式のまま、何ページ目かと前のページのカーソルを URL に持って
 * ページ送りを出す（`cursor-pages`）。
 */
export default async function NoticesPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const resolved = await searchParams;
  const { viewer, shell } = await requireAppScreen("/notices", resolved);
  const rawQ = resolved.q;
  const { position, malformed: malformedPosition } = readCursorPosition(resolved, { legacyCursorOnly: true });
  const malformed = malformedPosition || Array.isArray(rawQ) ||
    Object.keys(resolved).some((key) => !(["q", ...cursorParamNames] as readonly string[]).includes(key));
  const q = typeof rawQ === "string" ? rawQ : "";
  const filters = new URLSearchParams();
  if (q.trim()) filters.set("q", q);
  const query = new URLSearchParams(filters);
  if (position.cursor) query.set("cursor", position.cursor);
  let result: SearchResult;

  if (malformed) {
    result = { kind: "invalid", message: "検索条件を確認してください。" };
  } else if (q.trim() && !publicNoticeFilters.q.unwrap().safeParse(q).success) {
    result = { kind: "keyword", message: "キーワードは前後空白を除いて1〜100文字で入力してください。" };
  } else {
    try {
      const { data, page } = await readForScreen((db) =>
        searchNotices(db, viewer, parsePublicNoticeQuery(new URL(`http://app/notices?${query}`))));
      result = { kind: "ok", items: data.items, page };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      result = error.code === "INVALID_CURSOR"
        ? { kind: "invalid", message: "お知らせの続きを表示できませんでした。最初のページから表示し直してください。", cursorExpired: true }
        : { kind: "invalid", message: "検索条件を確認してください。" };
    }
  }

  const hrefs = cursorPageHrefs("/notices", filters, position, result.kind === "ok" ? result.page.nextCursor : null, { legacyCursorOnly: true });
  const canCreate = viewer.profileState === "public" && viewer.baseRole !== "student";
  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="NEWS" even title="お知らせ"
        actions={canCreate ? (
          <Link className={buttonClassName({ pill: true })} href="/notices/new">
            <PlusIcon size={18} />
            お知らせを作成
          </Link>
        ) : null} />

      <div className={styles.page}>
        <NoticeSectionNav current="public" adminLink={shell.canAccessAdmin} />
        {/* 適用中の条件が変わる画面内の遷移（共通ナビなど）では、未送信の入力を残さず入力欄を作り直す。 */}
        <NoticeSearchForm key={hrefs.firstHref} q={q} error={result.kind === "keyword" ? result.message : undefined} />
        {result.kind === "invalid" ? (
          <div id={resultErrorId} className={styles.error} role="alert" tabIndex={-1}>
            <p>{result.message}</p>
            {result.cursorExpired ? <Link href={hrefs.firstHref}>最初のページを表示する</Link> : null}
          </div>
        ) : null}
        {result.kind === "ok" ? (
          <NoticeResults items={result.items} page={result.page} filtered={Boolean(q.trim())} pageNumber={position.page}
            listSearch={hrefs.currentHref.split("?")[1] ?? ""}
            firstPageHref={hrefs.firstHref} prevPageHref={hrefs.prevHref} nextPageHref={hrefs.nextHref} />
        ) : null}
      </div>
      {/* サーバーで描画するたびに作り直し、検索・ページ送りの後なら結果の見出しなどへフォーカスを移す。 */}
      <ResultsFocus key={crypto.randomUUID()}
        targetId={result.kind === "keyword" ? noticeKeywordId : result.kind === "invalid" ? resultErrorId : noticeResultsId} />
    </AppShell>
  );
}
