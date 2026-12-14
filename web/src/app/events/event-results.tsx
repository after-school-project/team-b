import Link from "next/link";
import type { PageInfo } from "@/api/response";
import listStyles from "@/app/notices/notices.module.css";
import { ResultsPager } from "@/app/results-focus";
import { ChevronRightIcon } from "@/components/icons/Icons";
import { StatusBadge } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import type { EventListItem } from "@/events/event-list";
import { EventRowWhen, EventStamp, HoldingBadge } from "./event-parts";
import { formatLabels } from "./labels";
import styles from "./events.module.css";

/** 結果の見出しの ID。検索・ページ送りの後のフォーカス先。 */
export const eventResultsId = "event-results";

/**
 * イベント一覧の結果（EV-01。docs/DESIGN.md §8.3・§9.12）。件数・行の一覧（左に開催日）・ページ送り。
 * 行から詳細へ移るときは、一覧の位置（検索条件とページ）を詳細の URL に付け、詳細の「イベント一覧へ」で同じ位置へ戻す。
 * ページ送りの途中でイベントの非表示などがあり、取得した件数が全体の件数と合わなくなったときは、
 * 「ありません」と表示せず、ページ送りの代わりに案内と「最初のページを表示」を出す（`Pager`）。
 */
export function EventResults({ items, page, filtered, pageNumber, listSearch, firstPageHref, prevPageHref, nextPageHref }: {
  items: EventListItem[];
  page: PageInfo;
  /** キーワードか開催状態で絞り込んでいるか。 */
  filtered: boolean;
  /** 今のページ（1から）。ページ送りを入れる前の URL（`cursor` だけ）では分からないため null。 */
  pageNumber: number | null;
  /** 今の一覧の位置（検索条件とページ）。詳細へ渡す。 */
  listSearch: string;
  firstPageHref: string;
  prevPageHref: string | null;
  nextPageHref: string | null;
}) {
  // 2ページ目以降が空になったときは、ページ送りの案内だけを出す。
  const emptyAfterFirst = items.length === 0 && pageNumber !== 1;
  return (
    <section className={listStyles.results} aria-labelledby={eventResultsId}>
      <h2 id={eventResultsId} className={listStyles.resultsTitle} tabIndex={-1}>
        {filtered ? "検索結果" : "イベント"} <span className={listStyles.count}>{page.totalCount}</span>件
      </h2>
      {items.length === 0 ? (
        emptyAfterFirst ? null : (
          <div className={listStyles.empty}>
            <h3 className={listStyles.emptyTitle}>{filtered ? "条件に合うイベントはありません。" : "公開中のイベントはありません。"}</h3>
            {filtered ? <p className={listStyles.emptyText}>キーワードや開催状態を変えて検索してください。</p> : null}
          </div>
        )
      ) : (
        <ul className={styles.cards}>
          {items.map((item) => (
            <li key={item.id} className={cx(styles.row, styles.card)}>
              <EventStamp startsAt={item.startsAt} holdingState={item.holdingState} />
              <p className={styles.rowBadges}>
                <HoldingBadge state={item.holdingState} />
                <StatusBadge tone="neutral">{formatLabels[item.format]}</StatusBadge>
              </p>
              <h3 className={styles.rowTitle}>
                <Link className={styles.rowLink} href={`/events/${item.id}${listSearch ? `?${listSearch}` : ""}`}>{item.title}</Link>
              </h3>
              <p className={styles.rowMeta}>
                <EventRowWhen startsAt={item.startsAt} />
              </p>
              <ChevronRightIcon className={styles.rowChevron} size={20} />
            </li>
          ))}
        </ul>
      )}
      <ResultsPager
        label="イベント一覧のページ"
        page={pageNumber}
        pageSize={page.limit}
        totalCount={page.totalCount}
        itemCount={items.length}
        prevHref={prevPageHref}
        nextHref={nextPageHref}
        firstHref={firstPageHref}
        changedMessage={items.length === 0 ? "一覧が更新されました。最初のページから確認してください。" : undefined}
      />
    </section>
  );
}
