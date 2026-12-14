import Link from "next/link";
import type { PageInfo } from "@/api/response";
import { NoticeDate, originLabels } from "@/app/notices/components";
import { ConfirmNoticeAction } from "@/app/notices/notice-forms";
import { myNoticeHref } from "@/app/notices/notice-links";
import { ResultsPager } from "@/app/results-focus";
import { ChevronRightIcon } from "@/components/icons/Icons";
import { buttonClassName, StatusBadge, type StatusTone } from "@/components/ui";
import type { ManagedContent, ManagedNoticeListItem, RequestSummary, ReviewRequest } from "@/notices/notices";
import listStyles from "@/app/notices/notices.module.css";
import styles from "./my-notices.module.css";

type Tone = StatusTone;

export const publicationLabels: Record<ManagedNoticeListItem["publicationState"], { text: string; tone: Tone }> = {
  public: { text: "公開中", tone: "success" },
  hidden: { text: "管理者により非表示", tone: "warning" },
  deleted: { text: "削除済み", tone: "neutral" },
  unpublished: { text: "未公開", tone: "neutral" },
};

export const reviewLabels: Record<RequestSummary["status"], { text: string; tone: Tone }> = {
  pending: { text: "審査中", tone: "warning" },
  approved: { text: "承認済み", tone: "success" },
  rejected: { text: "却下", tone: "danger" },
  withdrawn: { text: "取り下げ済み", tone: "neutral" },
};

export const requestKindLabels: Record<RequestSummary["kind"], string> = { new: "新規申請", edit: "編集申請" };

/** 結果の見出しの ID。絞り込み・ページ送りの後のフォーカス先。 */
export const myNoticeResultsId = "my-notice-results";

/**
 * 自分のお知らせの一覧（NO-04。docs/DESIGN.md §8.3・§9.11）。件数・行の一覧（公開状態と最新の申請の状態のラベル）・ページ送り。
 * 行から詳細へ移るときは、一覧の位置（絞り込みとページ）を詳細の URL に付け、詳細の「自分のお知らせへ」で同じ位置へ戻す。
 */
export function MyNoticeResults({ items, page, position, pageNumber, firstPageHref, prevPageHref, nextPageHref }: {
  items: ManagedNoticeListItem[];
  page: PageInfo;
  /** 今の一覧の位置（絞り込みとページ）。 */
  position: URLSearchParams;
  pageNumber: number | null;
  firstPageHref: string;
  prevPageHref: string | null;
  nextPageHref: string | null;
}) {
  const sortByUpdated = position.get("sort") === "updated_desc";
  const emptyAfterFirst = items.length === 0 && pageNumber !== 1;
  return (
    <section className={listStyles.results} aria-labelledby={myNoticeResultsId}>
      <h2 id={myNoticeResultsId} className={listStyles.resultsTitle} tabIndex={-1}>
        自分のお知らせ <span className={listStyles.count}>{page.totalCount}</span>件
      </h2>
      {items.length === 0 ? (
        emptyAfterFirst ? null : (
          <div className={listStyles.empty}>
            <h3 className={listStyles.emptyTitle}>条件に合うお知らせはありません。</h3>
          </div>
        )
      ) : (
        <ul className={listStyles.list}>
          {items.map((item) => (
            <li key={item.id} className={listStyles.row}>
              <p className={listStyles.rowBadges}>
                <StatusBadge tone={publicationLabels[item.publicationState].tone}>{publicationLabels[item.publicationState].text}</StatusBadge>
                {item.publicationState !== "deleted" && item.latestRequestStatus ? (
                  <StatusBadge tone={reviewLabels[item.latestRequestStatus].tone}>{reviewLabels[item.latestRequestStatus].text}</StatusBadge>
                ) : null}
              </p>
              <h3 className={listStyles.rowTitle}>
                <Link className={listStyles.rowLink} href={myNoticeHref({ noticeId: item.id }, position)}>{item.title}</Link>
              </h3>
              <p className={listStyles.rowMeta}>
                <span>{sortByUpdated ? "更新" : "作成"} <NoticeDate value={sortByUpdated ? item.updatedAt : item.createdAt} /></span>
              </p>
              <ChevronRightIcon className={listStyles.rowChevron} size={20} />
            </li>
          ))}
        </ul>
      )}
      <ResultsPager
        label="自分のお知らせのページ"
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

/** 詳細の帯の説明に置く、投稿区分と公開状態のラベル。 */
export function ManagedNoticeBadges({ notice }: { notice: ManagedContent }) {
  return (
    <span className={styles.headerBadges}>
      <StatusBadge tone="info">{originLabels[notice.originKind]}</StatusBadge>
      <StatusBadge tone={publicationLabels[notice.publicationState].tone}>{publicationLabels[notice.publicationState].text}</StatusBadge>
    </span>
  );
}

/** 本文の見出しの ID。削除した後のフォーカス先。 */
const noticeBodyHeadingId = "notice-body-heading";

/**
 * 自分のお知らせの詳細の本文の面（NO-04）。審査中の編集申請があるときは、注意の案内を本文の上に置く。
 * 削除は控えめな危険のボタンから最終確認のダイアログ（§8.4）を開く。
 */
export function ManagedNoticeMain({ notice, title, retentionDays }: { notice: ManagedContent; title: string; retentionDays: number }) {
  const content = notice.deletedContent ?? notice.publicContent;
  const bodyLabel = notice.publicationState === "public" ? "公開中の本文"
    : notice.publicationState === "unpublished" ? "未公開の本文" : "本文";
  return (
    <div className={styles.detailMain}>
      {notice.pendingRequest?.kind === "edit" ? (
        <p className={styles.note}>
          {notice.publicationState === "hidden"
            // 編集が承認されても、管理者による非表示は解除されない（NO-27）。
            ? "編集申請を審査中です。承認されると本文は編集した内容に変わりますが、管理者による非表示は続き、管理者が復元するまで公開されません。審査中は編集できません。"
            : "編集申請を審査中です。承認されるまで、公開中の本文は変わりません。審査中は編集できません。"}
        </p>
      ) : null}
      <section className={styles.panel} aria-labelledby={noticeBodyHeadingId}>
        <header className={styles.panelHeader}>
          <h2 id={noticeBodyHeadingId} className={styles.panelTitle} tabIndex={-1}>{bodyLabel}</h2>
          {notice.publicationState === "hidden" ? <p className={styles.panelMeta}>管理者により非表示</p> : null}
          {notice.deletedAt ? (
            <p className={styles.panelMeta}>
              削除日 <NoticeDate value={notice.deletedAt} />
              {notice.retentionExpiresAt ? <>{" · "}閲覧期限 <NoticeDate value={notice.retentionExpiresAt} detailed /></> : null}
            </p>
          ) : null}
        </header>
        <div className={styles.body}>{content?.body ?? "表示できる本文はありません。"}</div>
      </section>
      {notice.capabilities.canDelete ? (
        <div className={styles.removeArea}>
          <ConfirmNoticeAction key={notice.id} operation="delete" subject={title} target={notice.id} version={notice.version}
            hasPendingEdit={notice.pendingRequest?.kind === "edit"} retentionDays={retentionDays} doneFocusId={noticeBodyHeadingId} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * 申請履歴（NO-04 の右の面。狭い画面では本文の下）。申請ごとに申請詳細（NO-05）へ移る。
 * 履歴の取得はカーソル方式のまま、「申請履歴の続きを表示」と「最初のページ」で読み進める。
 */
export function NoticeRequestHistory({ items, noticeId, historyError, position, requestCursor, firstPageHref, nextPageHref }: {
  items: RequestSummary[];
  noticeId: string;
  historyError: boolean;
  position: URLSearchParams;
  requestCursor?: string;
  firstPageHref?: string;
  nextPageHref?: string | null;
}) {
  return (
    <section className={styles.history} aria-labelledby="notice-history">
      <h2 id="notice-history" className={styles.panelTitle} tabIndex={-1}>申請履歴</h2>
      {historyError ? (
        <div className={styles.error} role="alert"><p>履歴の続きを表示できませんでした。最初のページから確認してください。</p></div>
      ) : items.length === 0 ? (
        <p className={styles.panelMeta}>申請履歴はありません。</p>
      ) : (
        <ol className={styles.historyList}>
          {items.map((item) => (
            <li key={item.id}>
              <Link className={styles.historyLink} href={myNoticeHref({ noticeId, requestId: item.id, requestCursor }, position)}>
                <span className={styles.historyMain}>
                  <strong>{requestKindLabels[item.kind]}</strong>
                  <StatusBadge tone={reviewLabels[item.status].tone}>{reviewLabels[item.status].text}</StatusBadge>
                </span>
                <span className={styles.historyMeta}>受付 <NoticeDate value={item.submittedAt} detailed /></span>
                <ChevronRightIcon className={styles.historyChevron} size={18} />
              </Link>
            </li>
          ))}
        </ol>
      )}
      {firstPageHref || nextPageHref ? (
        <nav className={styles.historyPager} aria-label="申請履歴のページ送り">
          {firstPageHref ? <Link className={buttonClassName({ variant: "secondary", compact: true })} href={firstPageHref}>最初のページ</Link> : null}
          {nextPageHref ? <Link className={buttonClassName({ variant: "secondary", compact: true })} href={nextPageHref}>申請履歴の続きを表示</Link> : null}
        </nav>
      ) : null}
    </section>
  );
}

/** 審査状況の見出しの ID。取り下げた後のフォーカス先。 */
const reviewSummaryId = "review-summary";

/**
 * 申請詳細（NO-05。docs/DESIGN.md §9.11）。左に申請した内容、右（300px）に審査状況（申請日時・審査日時・却下理由）と
 * 操作（修正して再申請、取り下げは最終確認のダイアログ）。
 */
export function NoticeRequestDetail({ request, resubmitHref }: { request: ReviewRequest; resubmitHref: string }) {
  return (
    <div className={styles.detailGrid}>
      <article className={styles.panel} aria-labelledby="request-title">
        <header className={styles.panelHeader}>
          <p className={styles.panelEyebrow}>申請した内容</p>
          <h2 id="request-title" className={styles.requestTitle}>{request.content.title}</h2>
        </header>
        <div className={styles.body}>{request.content.body}</div>
      </article>

      <section className={styles.summary} aria-labelledby={reviewSummaryId}>
        <h2 id={reviewSummaryId} className={styles.panelTitle} tabIndex={-1}>審査状況</h2>
        <dl className={styles.summaryList}>
          <div><dt>申請日時</dt><dd><NoticeDate value={request.submittedAt} detailed /></dd></div>
          {request.decidedAt ? <div><dt>審査日時</dt><dd><NoticeDate value={request.decidedAt} detailed /></dd></div> : null}
          {request.decisionReason ? <div><dt>却下理由</dt><dd className={styles.preserveLines}>{request.decisionReason}</dd></div> : null}
          {request.withdrawalReason ? <div><dt>取り下げ理由</dt><dd className={styles.preserveLines}>{request.withdrawalReason}</dd></div> : null}
        </dl>
        {request.status === "pending" ? (
          <p className={styles.summaryLead}>{request.kind === "edit"
            ? "編集内容は承認後に公開版に反映されます。"
            : "承認されるまでこのお知らせは公開されません。"}</p>
        ) : null}
        <div className={styles.summaryActions}>
          {request.capabilities.canResubmit ? <Link className={buttonClassName({})} href={resubmitHref}>修正して再申請</Link> : null}
          {request.capabilities.canWithdraw ? (
            <ConfirmNoticeAction key={request.id} operation="withdraw" subject={request.content.title} target={request.id}
              version={request.version} doneFocusId={reviewSummaryId} />
          ) : null}
        </div>
      </section>
    </div>
  );
}
