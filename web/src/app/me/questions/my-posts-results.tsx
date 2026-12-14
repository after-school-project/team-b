import Link from "next/link";
import type { PageInfo } from "@/api/response";
import { htmlDateTime } from "@/app/html-date-time";
import { formatDateTime } from "@/app/questions/labels";
import { ResultsPager } from "@/app/results-focus";
import { ChevronRightIcon } from "@/components/icons/Icons";
import { StatusBadge } from "@/components/ui";
import type { MyQaItem, MyQaKind } from "@/qa/my-posts";
import styles from "./page.module.css";

/** 結果の見出しの ID。ページ送りの後のフォーカス先。 */
export const myPostsResultsId = "my-posts-results";

export const myQaKindLabels: Record<MyQaKind, string> = {
  question: "質問", answer: "回答", comment: "コメント", reply: "返信",
};

/** 一覧の見出し。質問は題名、回答等は親の質問の題名を示す。題名を返さない質問は状態で示す。 */
function itemTitle(item: MyQaItem): string {
  if (item.kind === "question") return item.questionTitle ?? "表示できない質問";
  const kind = myQaKindLabels[item.kind];
  if (item.questionTitle !== null) return `「${item.questionTitle}」への${kind}`;
  return item.questionState === "deleted" ? `削除された質問への${kind}` : `表示できない質問への${kind}`;
}

type MyPostsResultsProps = {
  items: MyQaItem[];
  page: PageInfo;
  kind: MyQaKind | "all";
  /** 今のページ（1から）。ページ送りを入れる前の URL（`cursor` だけ）では分からないため null。 */
  pageNumber: number | null;
  /** 種類を保ったまま最初のページ・前後のページを表示するURL。端のページでは null。 */
  firstPageHref: string;
  prevPageHref: string | null;
  nextPageHref: string | null;
};

/**
 * 自分のQ&A投稿の一覧（GE-05。docs/DESIGN.md §8.3・§9.9）。件数・行の一覧（題名の下に本文の冒頭）・ページ送り。
 * 各投稿から QA-02 へ移動する。削除済みの質問の題名は表示せず、その下に残る自分の回答等への導線だけを示す。
 * ページ送りの途中で投稿の削除などがあると、該当する投稿が残っていても続きのページが空になる。
 * この場合は「ありません」と表示せず、ページ送りの代わりに案内と「最初のページを表示」を出す（`Pager`）。
 */
export function MyPostsResults({ items, page, kind, pageNumber, firstPageHref, prevPageHref, nextPageHref }: MyPostsResultsProps) {
  // 2ページ目以降が空になったときは、投稿が残っていればページ送りの案内だけを出す（なくなったときは0件の案内も出す）。
  const emptyAfterFirst = items.length === 0 && pageNumber !== 1 && page.totalCount > 0;
  return (
    <section className={styles.results} aria-labelledby={myPostsResultsId}>
      <h2 id={myPostsResultsId} className={styles.resultsTitle} tabIndex={-1}>
        {kind === "all" ? "投稿" : myQaKindLabels[kind]} <span className={styles.count}>{page.totalCount}</span>件
      </h2>
      {items.length === 0 ? (
        emptyAfterFirst ? null : (
          <div className={styles.empty}>
            <h3 className={styles.emptyTitle}>
              {kind === "all" ? "まだ投稿はありません。" : `${myQaKindLabels[kind]}の投稿はありません。`}
            </h3>
          </div>
        )
      ) : (
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={`${item.kind}:${item.id}`} className={styles.row}>
              <p className={styles.rowBadges}>
                <StatusBadge tone={item.kind === "question" ? "info" : "neutral"}>{myQaKindLabels[item.kind]}</StatusBadge>
                {item.questionState === "deleted" ? <StatusBadge tone="neutral">質問は削除済み</StatusBadge> : null}
                {item.questionState === "hidden" ? (
                  <StatusBadge tone="neutral">{item.kind === "question" ? "非表示" : "質問は非表示"}</StatusBadge>
                ) : null}
              </p>
              <h3 className={styles.rowTitle}>
                <Link className={styles.rowLink} href={item.targetPath}>{itemTitle(item)}</Link>
              </h3>
              {item.excerpt ? <p className={styles.excerpt}>{item.excerpt}</p> : null}
              <p className={styles.rowMeta}>
                <time dateTime={htmlDateTime(item.createdAt)}>{formatDateTime(item.createdAt)}</time>
              </p>
              <ChevronRightIcon className={styles.rowChevron} size={20} />
            </li>
          ))}
        </ul>
      )}
      <ResultsPager
        label="投稿一覧のページ"
        page={pageNumber}
        pageSize={page.limit}
        totalCount={page.totalCount}
        itemCount={items.length}
        prevHref={prevPageHref}
        nextHref={nextPageHref}
        firstHref={firstPageHref}
        changedMessage={emptyAfterFirst
          ? "一覧が変わったため、この続きに表示できる投稿はありません。最初のページから確認してください。"
          : undefined}
      />
    </section>
  );
}
