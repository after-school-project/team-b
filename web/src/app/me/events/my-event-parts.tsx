import Link from "next/link";
import type { PageInfo } from "@/api/response";
import { EventFacts, EventRowWhen, EventStamp, HoldingBadge } from "@/app/events/event-parts";
import eventStyles from "@/app/events/events.module.css";
import { formatEventDateTime, htmlDateTime } from "@/app/events/labels";
import { myEventHref } from "@/app/events/my-event-links";
import myStyles from "@/app/me/notices/my-notices.module.css";
import listStyles from "@/app/notices/notices.module.css";
import { ResultsPager } from "@/app/results-focus";
import { ChevronRightIcon } from "@/components/icons/Icons";
import { buttonClassName, StatusBadge, type StatusTone } from "@/components/ui";
import type { EventContent } from "@/events/event-detail";
import type { HoldingState } from "@/events/holding-state";
import type { ManagedEventListItem } from "@/events/my-events";
import type { RequestSummary } from "@/notices/notices";

/*
 * 自分のイベント（EV-04）と申請詳細（EV-05）の部品（docs/DESIGN.md §9.12）。見た目は自分のお知らせ（§9.11）にそろえ、
 * 一覧の行の左に開催日を置く。ラベルの文言・色は置き換える前の画面と同じ。
 */

export const publicationBadges = {
  unpublished: { text: "未公開", tone: "neutral" },
  public: { text: "公開中", tone: "success" },
  hidden: { text: "管理者により非表示", tone: "warning" },
} satisfies Record<ManagedEventListItem["publicationState"], { text: string; tone: StatusTone }>;

export const reviewBadges = {
  pending: { text: "審査中", tone: "warning" },
  approved: { text: "承認済み", tone: "success" },
  rejected: { text: "却下", tone: "danger" },
  withdrawn: { text: "取り下げ済み", tone: "neutral" },
} satisfies Record<RequestSummary["status"], { text: string; tone: StatusTone }>;

export const requestKinds = { new: "新規申請", edit: "編集申請" } satisfies Record<RequestSummary["kind"], string>;

function Badge({ text, tone }: { text: string; tone: StatusTone }) {
  return <StatusBadge tone={tone}>{text}</StatusBadge>;
}

export function DateCorrectionBadge() {
  return <StatusBadge tone="danger">開催日の修正が必要</StatusBadge>;
}

export function DateTime({ value }: { value: string }) {
  return <time dateTime={htmlDateTime(value)}>{formatEventDateTime(value)}</time>;
}

/** 一覧の行と詳細の帯に出す状態のラベル：公開状態・開催状態・最新の申請の状態・開催日の修正が必要か。 */
export function ManagedEventBadges({ publicationState, holdingState, reviewStatus, needsDateCorrection }: {
  publicationState: ManagedEventListItem["publicationState"];
  holdingState: HoldingState | null;
  reviewStatus: RequestSummary["status"] | null;
  needsDateCorrection: boolean;
}) {
  return (
    <>
      <Badge {...publicationBadges[publicationState]} />
      {holdingState ? <HoldingBadge state={holdingState} /> : null}
      {reviewStatus ? <Badge {...reviewBadges[reviewStatus]} /> : null}
      {needsDateCorrection ? <DateCorrectionBadge /> : null}
    </>
  );
}

/** 結果の見出しの ID。絞り込み・ページ送りの後のフォーカス先。 */
export const myEventResultsId = "my-event-results";

/**
 * 自分のイベントの一覧の結果（EV-04。docs/DESIGN.md §8.3・§9.12）。件数・行の一覧（左に開催日）・ページ送り。
 * 行から詳細へ移るときは、一覧の位置（絞り込みとページ）を詳細の URL に付け、「自分のイベントへ」で同じ位置へ戻す。
 */
export function MyEventResults({ items, page, position, pageNumber, firstPageHref, prevPageHref, nextPageHref }: {
  items: ManagedEventListItem[];
  page: PageInfo;
  /** 今の一覧の位置（絞り込みとページ）。詳細へ渡す。 */
  position: URLSearchParams;
  /** 今のページ（1から）。ページ送りを入れる前の URL（`cursor` だけ）では分からないため null。 */
  pageNumber: number | null;
  firstPageHref: string;
  prevPageHref: string | null;
  nextPageHref: string | null;
}) {
  const emptyAfterFirst = items.length === 0 && pageNumber !== 1;
  return (
    <section className={listStyles.results} aria-labelledby={myEventResultsId}>
      <h2 id={myEventResultsId} className={listStyles.resultsTitle} tabIndex={-1}>
        イベント <span className={listStyles.count}>{page.totalCount}</span>件
      </h2>
      {items.length === 0 ? (
        emptyAfterFirst ? null : (
          <div className={listStyles.empty}>
            <h3 className={listStyles.emptyTitle}>条件に合うイベントはありません。</h3>
          </div>
        )
      ) : (
        <ul className={listStyles.list}>
          {items.map((item) => (
            <li key={item.id} className={eventStyles.row}>
              <EventStamp startsAt={item.startsAt} holdingState={item.holdingState} />
              <p className={eventStyles.rowBadges}>
                <ManagedEventBadges publicationState={item.publicationState} holdingState={item.holdingState}
                  reviewStatus={item.latestRequestStatus} needsDateCorrection={Boolean(item.pendingRequest?.needsDateCorrection)} />
              </p>
              <h3 className={eventStyles.rowTitle}>
                <Link className={eventStyles.rowLink} href={myEventHref({ eventId: item.id }, position)}>{item.title}</Link>
              </h3>
              <p className={eventStyles.rowMeta}>
                <EventRowWhen startsAt={item.startsAt} />
              </p>
              <ChevronRightIcon className={eventStyles.rowChevron} size={20} />
            </li>
          ))}
        </ul>
      )}
      <ResultsPager
        label="自分のイベント一覧のページ"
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

/** 内容の面：開催情報と内容（概要）。`eyebrow` を付けると、申請した内容の面（見出しはタイトル）にする。 */
export function EventContentPanel({ heading, eyebrow, content, holdingState, idPrefix }: {
  heading: string;
  eyebrow?: string;
  content: EventContent;
  holdingState: HoldingState | null;
  idPrefix: string;
}) {
  return (
    <section className={myStyles.panel} aria-labelledby={`${idPrefix}-heading`}>
      <header className={myStyles.panelHeader}>
        {eyebrow ? <p className={myStyles.panelEyebrow}>{eyebrow}</p> : null}
        <h2 id={`${idPrefix}-heading`} className={eyebrow ? myStyles.requestTitle : myStyles.panelTitle}>{heading}</h2>
      </header>
      <div className={eventStyles.panelFacts}>
        <EventFacts content={content} holdingState={holdingState} idPrefix={idPrefix} />
      </div>
      <h3 className={eventStyles.panelSubheading}>内容</h3>
      <div className={myStyles.body}>{content.description}</div>
    </section>
  );
}

/** 申請履歴の見出しの ID。狭い画面の「申請履歴へ」の移動先。 */
export const eventHistoryId = "event-history";

/**
 * 申請履歴（EV-04 の右の列。狭い画面では内容の下）。§8.3 のページ送りの対象に含めず、置き換える前と同じく
 * 「申請履歴の続きを表示」「最初のページを表示」で読み進める。
 */
export function EventRequestHistory({ eventId, items, historyError, position, requestCursor, firstPageHref, nextPageHref }: {
  eventId: string;
  items: RequestSummary[];
  historyError: boolean;
  position: URLSearchParams;
  requestCursor?: string;
  firstPageHref?: string;
  nextPageHref?: string | null;
}) {
  return (
    <section className={myStyles.history} aria-labelledby={eventHistoryId}>
      <h2 id={eventHistoryId} className={myStyles.panelTitle} tabIndex={-1}>申請履歴</h2>
      {historyError ? (
        <div className={myStyles.error} role="alert"><p>申請履歴の続きを表示できませんでした。最初のページから確認してください。</p></div>
      ) : items.length === 0 ? (
        <p className={myStyles.panelMeta}>申請履歴はありません。</p>
      ) : (
        <ol className={myStyles.historyList}>
          {items.map((item) => (
            <li key={item.id}>
              <Link className={myStyles.historyLink} href={myEventHref({ eventId, requestId: item.id, requestCursor }, position)}>
                <span className={myStyles.historyMain}>
                  <strong>{requestKinds[item.kind]}</strong>
                  <Badge {...reviewBadges[item.status]} />
                  {item.needsDateCorrection ? <DateCorrectionBadge /> : null}
                </span>
                <span className={myStyles.historyMeta}>受付 <DateTime value={item.submittedAt} /></span>
                <ChevronRightIcon className={myStyles.historyChevron} size={18} />
              </Link>
            </li>
          ))}
        </ol>
      )}
      {firstPageHref || nextPageHref ? (
        <nav className={myStyles.historyPager} aria-label="申請履歴のページ">
          {firstPageHref ? <Link className={buttonClassName({ variant: "secondary", compact: true })} href={firstPageHref}>最初のページを表示</Link> : null}
          {nextPageHref ? <Link className={buttonClassName({ variant: "secondary", compact: true })} href={nextPageHref}>申請履歴の続きを表示</Link> : null}
        </nav>
      ) : null}
    </section>
  );
}
