import type { Metadata } from "next";
import Link from "next/link";
import type { PageInfo } from "@/api/response";
import { ApiError } from "@/api/response";
import { cursorPageHrefs } from "@/app/cursor-pages";
import { ResultsFocus } from "@/app/results-focus";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { parseAlumniQuery, searchAlumni, type PublicProfile } from "@/profile/public-profile";
import { alumniResultsId, AlumniResults } from "./alumni-results";
import { alumniFormErrorId, AlumniSearchForm } from "./alumni-search-form";
import { alumniFieldErrors, readAlumniParams, type AlumniFieldErrors } from "./field-errors";
import styles from "./page.module.css";

export const metadata: Metadata = { title: "卒業生検索" };

type SearchResult =
  | { kind: "ok"; items: PublicProfile[]; page: PageInfo }
  /** 修正が必要な欄がある。案内は検索フォームに表示する。 */
  | { kind: "fields"; errors: AlumniFieldErrors }
  /** 特定の欄によらない誤り。 */
  | { kind: "invalid"; message: string; cursorExpired?: true };

/** 結果を出せないときの案内の ID。ページ送りの後のフォーカス先。 */
const resultErrorId = "alumni-results-error";

/**
 * GE-04 卒業生検索（docs/DESIGN.md §9.8）。掲載希望があり、プロフィール公開中の卒業生・卒業予定の在校生だけを表示する。
 * 一覧の取得はカーソル方式のまま、何ページ目かと前のページのカーソルを URL に持ってページ送りを出す（`cursor-pages`）。
 */
export default async function AlumniPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const resolved = await searchParams;
  const { viewer, shell } = await requireAppScreen("/alumni", resolved);
  const { values, filters, query, position, malformed } = readAlumniParams(resolved);
  const errors = alumniFieldErrors(values);

  let result: SearchResult;
  if (malformed) {
    result = { kind: "invalid", message: "検索条件を確認してください。" };
  } else if (Object.keys(errors).length > 0) {
    result = { kind: "fields", errors };
  } else {
    try {
      const { data, page } = await readForScreen(async (db) =>
        searchAlumni(db, viewer, parseAlumniQuery(new URL(`http://app/alumni?${query}`))));
      result = { kind: "ok", items: data.items, page };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      result = error.code === "INVALID_CURSOR"
        ? { kind: "invalid", message: "検索結果の続きを表示できませんでした。最初のページから表示し直してください。", cursorExpired: true }
        : { kind: "invalid", message: "検索条件を確認してください。" };
    }
  }

  const hrefs = cursorPageHrefs("/alumni", filters, position, result.kind === "ok" ? result.page.nextCursor : null);
  const renderKey = crypto.randomUUID();

  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="ALUMNI" even title="卒業生検索" description="卒業生検索への掲載を希望した、卒業生と卒業予定の在校生を探せます。" />

      <div className={styles.page}>
        {/* 条件が変わったときは入力欄を作り直す。同じ条件を再送しても、欄に誤りがあれば絞り込みを開き直す。 */}
        <AlumniSearchForm key={result.kind === "fields" ? renderKey : hrefs.firstHref}
          values={values} errors={result.kind === "fields" ? result.errors : {}} />

        {result.kind === "invalid" ? (
          <div id={resultErrorId} className={styles.error} role="alert" tabIndex={-1}>
            <p>{result.message}</p>
            {result.cursorExpired ? <Link href={hrefs.firstHref}>最初のページを表示する</Link> : null}
          </div>
        ) : null}
        {result.kind === "ok" ? (
          <AlumniResults
            items={result.items}
            page={result.page}
            pageNumber={position.page}
            firstPageHref={hrefs.firstHref}
            prevPageHref={hrefs.prevHref}
            nextPageHref={hrefs.nextHref}
          />
        ) : null}
      </div>
      {/* サーバーで描画するたびに作り直し、検索・ページ送りの後なら結果の見出しなどへフォーカスを移す。 */}
      <ResultsFocus key={renderKey}
        targetId={result.kind === "fields" ? alumniFormErrorId : result.kind === "invalid" ? resultErrorId : alumniResultsId} />
    </AppShell>
  );
}
