import Link from "next/link";
import type { PageInfo } from "@/api/response";
import { htmlDateTime } from "@/app/html-date-time";
import { ChatIcon, ChevronRightIcon } from "@/components/icons/Icons";
import { Avatar, StatusBadge } from "@/components/ui";
import type { QuestionListItem } from "@/qa/questions";
import { formatDateTime, resolutionLabels } from "./labels";
import { ResultsPager } from "@/app/results-focus";
import styles from "./page.module.css";

/** 結果の見出しの ID。検索・ページ送りの後のフォーカス先。 */
export const questionResultsId = "question-results";

type QuestionResultsProps = {
  items: QuestionListItem[];
  page: PageInfo;
  /** 検索条件を指定しているか。 */
  filtered: boolean;
  /** 今のページ（1から）。ページ送りを入れる前の URL（`cursor` だけ）では分からないため null。 */
  pageNumber: number | null;
  /** 検索条件を保ったまま最初のページ・前後のページを表示するURL。端のページでは null。 */
  firstPageHref: string;
  prevPageHref: string | null;
  nextPageHref: string | null;
};

/**
 * Q&A一覧の結果（QA-01。docs/DESIGN.md §8.3・§9.3）。件数・行の一覧・ページ送り。
 * ページ送りの途中で質問の削除や非表示があると、取得した件数・次のページの有無が全体の件数と合わなくなる。
 * この場合は「ありません」と表示せず、ページ送りの代わりに案内と「最初のページを表示」を出す（`Pager`）。
 */
export function QuestionResults({ items, page, filtered, pageNumber, firstPageHref, prevPageHref, nextPageHref }: QuestionResultsProps) {
  // 2ページ目以降が空になったときは、ページ送りの案内だけを出す。
  const emptyAfterFirst = items.length === 0 && pageNumber !== 1;
  return (
    <section className={styles.results} aria-labelledby={questionResultsId}>
      <h2 id={questionResultsId} className={styles.resultsTitle} tabIndex={-1}>
        質問 <span className={styles.count}>{page.totalCount}</span>件
      </h2>
      {items.length === 0 ? (
        emptyAfterFirst ? null : (
          <div className={styles.empty}>
            <h3 className={styles.emptyTitle}>{filtered ? "条件に合う質問はありません。" : "まだ質問はありません。"}</h3>
            {filtered ? <p className={styles.emptyText}>キーワードや絞り込みを変えて検索してください。</p> : null}
          </div>
        )
      ) : (
        <ul className={styles.list}>
          {items.map((question) => (
            <li key={question.id} className={styles.row}>
              <p className={styles.rowBadges}>
                <StatusBadge tone="info">{question.category.name}</StatusBadge>
                <StatusBadge tone={question.resolution === "resolved" ? "success" : "warning"}>
                  {resolutionLabels[question.resolution]}
                </StatusBadge>
              </p>
              <h3 className={styles.rowTitle}>
                <Link className={styles.rowLink} href={`/questions/${question.id}`}>{question.title}</Link>
              </h3>
              <p className={styles.rowMeta}>
                <span className={styles.author}>
                  <Avatar name={question.author.displayName} size="sm" />
                  {question.author.displayName}
                </span>
                <time dateTime={htmlDateTime(question.createdAt)}>{formatDateTime(question.createdAt)}</time>
                <span className={styles.responses}>
                  <ChatIcon size={16} />
                  回答・コメント {question.responseCount}件
                </span>
              </p>
              <ChevronRightIcon className={styles.rowChevron} size={20} />
            </li>
          ))}
        </ul>
      )}
      <ResultsPager
        label="質問一覧のページ"
        page={pageNumber}
        pageSize={page.limit}
        totalCount={page.totalCount}
        itemCount={items.length}
        prevHref={prevPageHref}
        nextHref={nextPageHref}
        firstHref={firstPageHref}
        changedMessage={items.length === 0
          ? "一覧が変わったため、このページに表示できる質問はありません。最初のページから確認してください。"
          : undefined}
      />
    </section>
  );
}
