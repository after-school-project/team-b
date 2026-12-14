import type { Metadata } from "next";
import Link from "next/link";
import { ApiError, type PageInfo } from "@/api/response";
import { cursorPageHrefs } from "@/app/cursor-pages";
import { canWriteContent } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { PlusIcon } from "@/components/icons/Icons";
import { buttonClassName, PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { listQuestionCategories, parseQuestionQuery, searchQuestions, type QuestionListItem } from "@/qa/questions";
import { hasQuestionFilter, keywordError, readQuestionParams } from "./question-filters";
import { questionResultsId, QuestionResults } from "./question-results";
import { QuestionSearchForm } from "./question-search-form";
import { ResultsFocus } from "@/app/results-focus";
import styles from "./page.module.css";

export const metadata: Metadata = { title: "Q&A" };

type SearchResult =
  | { kind: "ok"; items: QuestionListItem[]; page: PageInfo }
  /** キーワードの修正が必要。案内は検索フォームに表示する。 */
  | { kind: "keyword"; error: string }
  /** 特定の欄によらない誤り。 */
  | { kind: "invalid"; message: string; cursorExpired?: true };

/** 結果を出せないときの案内の ID。ページ送りの後のフォーカス先。 */
const resultErrorId = "question-results-error";

/**
 * QA-01 Q&A一覧・検索（docs/DESIGN.md §9.3）。公開中・未削除の質問だけを表示する。
 * 一覧の取得はカーソル方式のまま、何ページ目かと前のページのカーソルを URL に持ってページ送りを出す（`cursor-pages`）。
 */
export default async function QuestionsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const resolved = await searchParams;
  const { viewer, shell } = await requireAppScreen("/questions", resolved);
  const { values, filters, query, position, malformed } = readQuestionParams(resolved);
  const categories = await readForScreen((db) => listQuestionCategories(db));
  const invalidKeyword = keywordError(values.q);

  let result: SearchResult;
  if (malformed) {
    result = { kind: "invalid", message: "検索条件を確認してください。" };
  } else if (invalidKeyword) {
    result = { kind: "keyword", error: invalidKeyword };
  } else {
    try {
      const { data, page } = await readForScreen(async (db) =>
        searchQuestions(db, viewer, parseQuestionQuery(new URL(`http://app/questions?${query}`))));
      result = { kind: "ok", items: data.items, page };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      result = error.code === "INVALID_CURSOR"
        ? { kind: "invalid", message: "質問の続きを表示できませんでした。最初のページから表示し直してください。", cursorExpired: true }
        : { kind: "invalid", message: "検索条件を確認してください。" };
    }
  }

  const hrefs = cursorPageHrefs("/questions", filters, position, result.kind === "ok" ? result.page.nextCursor : null);
  const current = hrefs.currentHref;

  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="QUESTIONS" even title="Q&A" description="在校生・卒業生・学校職員の質問を探せます。"
        actions={canWriteContent(viewer) ? (
          <Link className={buttonClassName({ pill: true })}
            href={current === "/questions" ? "/questions/new" : `/questions/new?${new URLSearchParams({ from: current })}`}>
            <PlusIcon size={18} />
            質問を投稿
          </Link>
        ) : null} />

      <div className={styles.page}>
        {/* 適用中の条件が変わる画面内の遷移（共通ナビなど）では、未送信の入力を残さず入力欄を作り直す。 */}
        <QuestionSearchForm key={hrefs.firstHref} categories={categories} values={values}
          keywordError={result.kind === "keyword" ? result.error : undefined} />

        {result.kind === "invalid" ? (
          <div id={resultErrorId} className={styles.error} role="alert" tabIndex={-1}>
            <p>{result.message}</p>
            {result.cursorExpired ? <Link href={hrefs.firstHref}>最初のページを表示する</Link> : null}
          </div>
        ) : null}
        {result.kind === "ok" ? (
          <QuestionResults
            items={result.items}
            page={result.page}
            filtered={hasQuestionFilter(values)}
            pageNumber={position.page}
            firstPageHref={hrefs.firstHref}
            prevPageHref={hrefs.prevHref}
            nextPageHref={hrefs.nextHref}
          />
        ) : null}
      </div>
      {/* サーバーで描画するたびに作り直し、検索・ページ送りの後なら結果の見出しなどへフォーカスを移す。 */}
      <ResultsFocus key={crypto.randomUUID()}
        targetId={result.kind === "keyword" ? "question-q" : result.kind === "invalid" ? resultErrorId : questionResultsId} />
    </AppShell>
  );
}
