import type { Metadata } from "next";
import Link from "next/link";
import { ApiError, type PageInfo } from "@/api/response";
import { cursorPageHrefs, cursorParamNames, readCursorPosition } from "@/app/cursor-pages";
import { ResultsFocus } from "@/app/results-focus";
import { canWriteContent } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { PlusIcon } from "@/components/icons/Icons";
import { buttonClassName, PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { listMyQaPosts, myQaKinds, parseMyQaQuery, type MyQaItem, type MyQaKind } from "@/qa/my-posts";
import { myPostsResultsId, MyPostsResults, myQaKindLabels } from "./my-posts-results";
import styles from "./page.module.css";

export const metadata: Metadata = { title: "自分のQ&A" };

type Result =
  | { kind: "ok"; items: MyQaItem[]; page: PageInfo }
  | { kind: "invalid"; message: string };

const kindOptions = ["all", ...myQaKinds] as const;

function kindHref(kind: MyQaKind | "all"): string {
  return kind === "all" ? "/me/questions" : `/me/questions?${new URLSearchParams({ kind })}`;
}

/** 結果を出せないときの案内の ID。ページ送りの後のフォーカス先。 */
const resultErrorId = "my-posts-error";

/**
 * GE-05 自分のQ&A投稿一覧（docs/DESIGN.md §9.9）。本人の質問・回答・コメント・返信を新しい順に表示し、種類のタブで絞り込める。
 * プロフィール非表示中も、本人の既存投稿を確認して QA-02 で削除できる。
 * 一覧の取得はカーソル方式のまま、何ページ目かと前のページのカーソルを URL に持ってページ送りを出す（`cursor-pages`）。
 * 種類（kind）はタブとページ送りのどのリンクにも付ける。
 */
export default async function MyQuestionsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell } = await requireAppScreen("/me/questions", params);

  const filters = new URLSearchParams();
  let malformed = false;
  for (const [name, value] of Object.entries(params)) {
    if (!(["kind", ...cursorParamNames] as readonly string[]).includes(name) || typeof value !== "string") malformed = true;
    else if (name === "kind" && value !== "") filters.set(name, value);
  }
  const { position, malformed: malformedPosition } = readCursorPosition(params);
  const selected = kindOptions.find((option) => option === (filters.get("kind") ?? "all"));
  const query = new URLSearchParams(filters);
  if (position.cursor) query.set("cursor", position.cursor);

  let result: Result;
  if (malformed || malformedPosition || !selected) {
    result = { kind: "invalid", message: "一覧の条件を確認してください。" };
  } else {
    try {
      const { data, page } = await readForScreen((db) =>
        listMyQaPosts(db, viewer, parseMyQaQuery(new URL(`http://app/me/qa-posts?${query}`))));
      result = { kind: "ok", items: data.items, page };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      result = {
        kind: "invalid",
        message: error.code === "INVALID_CURSOR"
          ? "一覧の続きを表示できませんでした。最初のページから表示し直してください。"
          : "一覧の条件を確認してください。",
      };
    }
  }

  const current = selected ?? "all";
  const hrefs = cursorPageHrefs("/me/questions", current === "all" ? new URLSearchParams() : new URLSearchParams({ kind: current }),
    position, result.kind === "ok" ? result.page.nextCursor : null);

  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="MY Q&A" title="自分のQ&A"
        description="自分の質問・回答・コメント・返信を確認できます。削除した投稿は表示されません。"
        actions={canWriteContent(viewer) ? (
          <Link className={buttonClassName({ pill: true })} href="/questions/new">
            <PlusIcon size={18} />
            質問を投稿
          </Link>
        ) : null} />

      <div className={styles.page}>
        <nav className={styles.kinds} aria-label="投稿の種類">
          <ul>
            {kindOptions.map((option) => (
              <li key={option}>
                <Link href={kindHref(option)} aria-current={option === current ? "page" : undefined}>
                  {option === "all" ? "すべて" : myQaKindLabels[option]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {result.kind === "invalid" ? (
          <div id={resultErrorId} className={styles.error} role="alert" tabIndex={-1}>
            <p>{result.message}</p>
            <Link href="/me/questions">一覧を開き直す</Link>
          </div>
        ) : (
          <MyPostsResults items={result.items} page={result.page} kind={current} pageNumber={position.page}
            firstPageHref={hrefs.firstHref} prevPageHref={hrefs.prevHref} nextPageHref={hrefs.nextHref} />
        )}
      </div>
      {/* サーバーで描画するたびに作り直し、ページ送りの後なら結果の見出しなどへフォーカスを移す。 */}
      <ResultsFocus key={crypto.randomUUID()} targetId={result.kind === "invalid" ? resultErrorId : myPostsResultsId} />
    </AppShell>
  );
}
