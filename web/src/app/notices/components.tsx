import Link from "next/link";
import type { PageInfo } from "@/api/response";
import { htmlDateTime } from "@/app/html-date-time";
import { ResultsPager } from "@/app/results-focus";
import { ArrowLeftIcon, ArrowRightIcon, ChevronRightIcon } from "@/components/icons/Icons";
import { Avatar, StatusBadge } from "@/components/ui";
import { HIDDEN_AUTHOR_NAME } from "@/notices/category";
import type { NoticeListItem, PublicNotice } from "@/notices/notices";
import styles from "./notices.module.css";

const dateOnly = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric",
});
const dateAndTime = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit",
});

/** 日付（`detailed` で時刻まで）。 */
export function NoticeDate({ value, detailed = false }: { value: string; detailed?: boolean }) {
  return <time dateTime={htmlDateTime(value)}>{(detailed ? dateAndTime : dateOnly).format(new Date(value))}</time>;
}

export const originLabels: Record<NoticeListItem["originKind"], string> = { school: "学校公式", alumni: "卒業生" };

/**
 * 公開のお知らせ・自分のお知らせの下線のタブ（§8.3）と、管理権限がある利用者への「お知らせの審査・公開管理」。
 */
export function NoticeSectionNav({ current, adminLink = false }: { current: "public" | "mine"; adminLink?: boolean }) {
  return (
    <div className={styles.toolbar}>
      <nav className={styles.sectionNav} aria-label="お知らせのメニュー">
        <Link href="/notices" aria-current={current === "public" ? "page" : undefined}>公開のお知らせ</Link>
        <Link href="/me/notices" aria-current={current === "mine" ? "page" : undefined}>自分のお知らせ</Link>
      </nav>
      {adminLink ? (
        <Link className={styles.adminLink} href="/admin/notices">
          お知らせの審査・公開管理
          <ArrowRightIcon size={16} />
        </Link>
      ) : null}
    </div>
  );
}

/** 結果の見出しの ID。検索・ページ送りの後のフォーカス先。 */
export const noticeResultsId = "notice-results";

/**
 * お知らせ一覧の結果（NO-01。docs/DESIGN.md §8.3・§9.11）。件数・行の一覧（状態ラベルは投稿区分）・ページ送り。
 * 行から詳細へ移るときは、一覧の位置（検索条件とページ）を詳細の URL に付け、詳細の「お知らせ一覧へ」で同じ位置へ戻す。
 * ページ送りの途中でお知らせの削除や非表示があり、取得した件数が全体の件数と合わなくなったときは、
 * 「ありません」と表示せず、ページ送りの代わりに案内と「最初のページを表示」を出す（`Pager`）。
 */
export function NoticeResults({ items, page, filtered, pageNumber, listSearch, firstPageHref, prevPageHref, nextPageHref }: {
  items: NoticeListItem[];
  page: PageInfo;
  /** キーワードを指定しているか。 */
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
    <section className={styles.results} aria-labelledby={noticeResultsId}>
      <h2 id={noticeResultsId} className={styles.resultsTitle} tabIndex={-1}>
        {filtered ? "検索結果" : "お知らせ"} <span className={styles.count}>{page.totalCount}</span>件
      </h2>
      {items.length === 0 ? (
        emptyAfterFirst ? null : (
          <div className={styles.empty}>
            <h3 className={styles.emptyTitle}>{filtered ? "条件に合うお知らせはありません。" : "公開中のお知らせはありません。"}</h3>
            {filtered ? <p className={styles.emptyText}>キーワードを変えて検索してください。</p> : null}
          </div>
        )
      ) : (
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={item.id} className={styles.row}>
              <p className={styles.rowBadges}>
                <StatusBadge tone="info">{originLabels[item.originKind]}</StatusBadge>
              </p>
              <h3 className={styles.rowTitle}>
                <Link className={styles.rowLink} href={`/notices/${item.id}${listSearch ? `?${listSearch}` : ""}`}>{item.title}</Link>
              </h3>
              <p className={styles.rowMeta}>
                <span className={styles.author}>
                  <Avatar name={item.author.displayName} size="sm" />
                  {item.author.displayName}
                </span>
                <NoticeDate value={item.firstPublishedAt} />
              </p>
              <ChevronRightIcon className={styles.rowChevron} size={20} />
            </li>
          ))}
        </ul>
      )}
      <ResultsPager
        label="お知らせ一覧のページ"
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

/**
 * お知らせ詳細（NO-02。docs/DESIGN.md §9.11）。読み物のページ：白い面に、読みやすい幅で本文を置く。
 * 投稿者のプロフィールが非表示のときは「非公開ユーザー」と表示し、プロフィールへのリンクを出さない。
 */
export function PublicNoticeDetail({ notice, listHref }: { notice: PublicNotice; listHref: string }) {
  const authorHidden = notice.author.displayName === HIDDEN_AUTHOR_NAME;
  return (
    <div className={styles.readingPage}>
      <div className={styles.reading}>
        <p className={styles.topBar}>
          <Link className={styles.back} href={listHref}>
            <ArrowLeftIcon size={20} />
            お知らせ一覧へ
          </Link>
        </p>
        <article className={styles.article} aria-labelledby="notice-title">
          <header className={styles.articleHeader}>
            <p className={styles.articleBadges}>
              <StatusBadge tone="info">{originLabels[notice.originKind]}</StatusBadge>
              <StatusBadge tone="neutral">{notice.category.name}</StatusBadge>
            </p>
            <h1 id="notice-title" className={styles.articleTitle}>{notice.content.title}</h1>
            <div className={styles.byline}>
              {authorHidden ? <span className={styles.withheldAvatar} aria-hidden="true" /> : <Avatar name={notice.author.displayName} />}
              <p className={styles.bylineText}>
                {authorHidden ? <span className={styles.bylineName}>{notice.author.displayName}</span> : (
                  <Link className={styles.authorLink} href={`/users/${encodeURIComponent(notice.author.userId)}`}>
                    {notice.author.displayName}
                  </Link>
                )}
                <span className={styles.bylineSub}><NoticeDate value={notice.firstPublishedAt} />に公開</span>
              </p>
            </div>
          </header>
          <div className={styles.articleBody}>{notice.content.body}</div>
        </article>
      </div>
    </div>
  );
}
