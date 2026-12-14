import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { uuid } from "@/api/request";
import { ApiError, type PageInfo } from "@/api/response";
import type { Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { cursorPageHrefs, cursorParamNames, readCursorPosition } from "@/app/cursor-pages";
import { EventSectionNav } from "@/app/events/event-parts";
import eventStyles from "@/app/events/events.module.css";
import { originLabels } from "@/app/events/labels";
import { myEventEditHref, myEventHref, myEventListPosition } from "@/app/events/my-event-links";
import myStyles from "@/app/me/notices/my-notices.module.css";
import listStyles from "@/app/notices/notices.module.css";
import { ResultsFocus } from "@/app/results-focus";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon, PlusIcon } from "@/components/icons/Icons";
import { buttonClassName, PageHeader, StatusBadge } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { readForScreen } from "@/db/screen-read";
import {
  listMyEventRequests, loadMyEvent, loadMyEventRequest, parseEventRequestQuery, parseMyEventQuery,
  searchMyEvents, type ManagedEventListItem,
} from "@/events/my-events";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";
import { CancelEvent } from "./cancel-event";
import { MyEventFilter } from "./my-event-filter";
import {
  DateCorrectionBadge, DateTime, EventContentPanel, eventHistoryId, EventRequestHistory, ManagedEventBadges,
  MyEventResults, myEventResultsId, requestKinds, reviewBadges,
} from "./my-event-parts";
import { WithdrawEventRequest } from "./withdraw-request";

export const metadata: Metadata = { title: "自分のイベント" };

// 承認で公開版を切り替えても強制非表示は解除しない（API設計書 §11・§17）。
const hiddenEditNotice = "承認されても、管理者が非表示を解除するまで一般の一覧・詳細には表示されません。";

/** 開催中止の案内の見出しの ID。中止した後のフォーカス先。 */
const cancelledHeadingId = "event-cancelled";
/** 審査状況の見出しの ID。取り下げた後のフォーカス先。 */
const reviewSummaryId = "review-summary";
/** 一覧を出せないときの案内の ID。ページ送りの後のフォーカス先。 */
const listErrorId = "my-event-results-error";

function hasUnknownParameters(params: ScreenSearchParams, allowed: readonly string[]) {
  return Object.entries(params).some(([key, value]) => !allowed.includes(key) || Array.isArray(value));
}

function readOwned<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
}

function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className={myStyles.back} href={href}><ArrowLeftIcon size={18} />{children}</Link>;
}

type ListResult = { kind: "ok"; items: ManagedEventListItem[]; page: PageInfo } | { kind: "invalid"; message: string };

/**
 * EV-04 一覧（docs/DESIGN.md §9.12）。状態の絞り込み・並び替えと、ページ送り（`cursor-pages`）。キーワード検索はない（機能要件 EV-18）。
 * ページ送りを入れる前の「次の20件を表示」はどのページの URL にも `cursor` だけを渡していたため、`cursor` だけの URL は
 * 何ページ目か分からない位置として開く。
 */
async function EventList({ viewer, params }: { viewer: Viewer; params: ScreenSearchParams }) {
  const { position: page, malformed } = readCursorPosition(params, { legacyCursorOnly: true });
  const filters = new URLSearchParams();
  for (const name of ["state", "sort"] as const) {
    const value = params[name];
    if (typeof value === "string" && value) filters.set(name, value);
  }
  let result: ListResult;
  if (malformed || hasUnknownParameters(params, ["state", "sort", ...cursorParamNames])) {
    result = { kind: "invalid", message: "一覧の条件を確認してください。" };
  } else {
    try {
      const query = new URLSearchParams(filters);
      if (page.cursor) query.set("cursor", page.cursor);
      const parsed = parseMyEventQuery(new URL(myEventHref({}, query), "http://app"));
      const referenceTime = new Date();
      const { data, page: pageInfo } = await readForScreen((db) => db.transaction((tx) => searchMyEvents(tx, viewer, parsed, referenceTime), {
        isolationLevel: "repeatable read", accessMode: "read only",
      }));
      result = { kind: "ok", items: data.items, page: pageInfo };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      result = { kind: "invalid", message: error.code === "INVALID_CURSOR" ? "一覧の続きを表示できませんでした。" : "一覧の条件を確認してください。" };
    }
  }
  const hrefs = cursorPageHrefs("/me/events", filters, page, result.kind === "ok" ? result.page.nextCursor : null,
    { legacyCursorOnly: true });
  const position = new URLSearchParams(hrefs.currentHref.split("?")[1] ?? "");

  return (
    <>
      <PageHeader label="MY EVENTS" title="自分のイベント"
        actions={viewer.profileState === "public" ? (
          <Link className={buttonClassName({ pill: true })} href="/events/new">
            <PlusIcon size={18} />
            イベントを作成
          </Link>
        ) : null} />
      <div className={listStyles.page}>
        <EventSectionNav current="mine" />
        {/* 適用中の条件が変わる画面内の遷移（共通ナビなど）では、未送信の選択を残さず作り直す。 */}
        <MyEventFilter key={hrefs.firstHref} state={filters.get("state") ?? "all"} sort={filters.get("sort") ?? "created_desc"} />
        {result.kind === "invalid" ? (
          <div id={listErrorId} className={listStyles.error} role="alert" tabIndex={-1}>
            <p>{result.message}</p>
            <Link href="/me/events">一覧を開き直す</Link>
          </div>
        ) : (
          <MyEventResults items={result.items} page={result.page} position={position} pageNumber={page.page}
            firstPageHref={hrefs.firstHref} prevPageHref={hrefs.prevHref} nextPageHref={hrefs.nextHref} />
        )}
      </div>
      {/* サーバーで描画するたびに作り直し、絞り込み・ページ送りの後なら結果の見出しなどへフォーカスを移す。 */}
      <ResultsFocus key={crypto.randomUUID()} targetId={result.kind === "invalid" ? listErrorId : myEventResultsId} />
    </>
  );
}

/**
 * EV-04 の詳細ビューと、その中の EV-05 申請詳細（docs/DESIGN.md §9.12）。どちらも本人のイベントだけを表示し、それ以外は404。
 * 見た目は自分のお知らせ（§9.11）にそろえる。左に内容、幅960px以上では右（300px）に申請履歴・審査状況を置く。
 */
async function EventDetails({ viewer, params, position }: {
  viewer: Viewer; params: ScreenSearchParams; position: URLSearchParams;
}) {
  if (hasUnknownParameters(params, ["event", "request", "requestCursor", "state", "sort", ...cursorParamNames])) notFound();
  const eventId = uuid.safeParse(params.event);
  if (!eventId.success) notFound();
  const id = eventId.data;
  const referenceTime = new Date();
  const event = await readOwned(() => readForScreen((db) => db.transaction((tx) => loadMyEvent(tx, viewer, id, referenceTime), {
    isolationLevel: "repeatable read", accessMode: "read only",
  })));
  const hidden = event.publicationState === "hidden";
  const title = event.publicContent?.title ?? "イベント";
  const requestCursor = typeof params.requestCursor === "string" ? params.requestCursor : undefined;
  const listHref = myEventHref({}, position);
  const detailHref = myEventHref({ eventId: id, requestCursor }, position);

  if (params.request !== undefined) {
    const requestId = uuid.safeParse(params.request);
    if (!requestId.success) notFound();
    const request = await readOwned(() => readForScreen((db) => db.transaction(
      (tx) => loadMyEventRequest(tx, viewer, requestId.data, referenceTime),
      { isolationLevel: "repeatable read", accessMode: "read only" },
    )));
    if (request.resourceId !== id) notFound();
    const { canEdit, canWithdraw, canResubmit } = request.capabilities;
    return (
      <>
        <PageHeader label="REQUEST" title={requestKinds[request.kind]}
          description={<span className={myStyles.headerBadges}>
            <StatusBadge tone={reviewBadges[request.status].tone}>{reviewBadges[request.status].text}</StatusBadge>
            {request.needsDateCorrection ? <DateCorrectionBadge /> : null}
          </span>}
          back={<BackLink href={detailHref}>イベントの詳細へ</BackLink>} />
        <div className={myStyles.page}>
          <div className={myStyles.detailGrid}>
            <div className={myStyles.detailMain}>
              {request.needsDateCorrection ? (
                <p className={eventStyles.dangerNote}>開始日が過ぎています。開始日を今日以降に修正するまで、この申請は審査されません。</p>
              ) : null}
              {request.status === "withdrawn" ? (
                <p className={eventStyles.endedPanel}>取り下げた申請は閲覧のみできます。再開やコピーはできません。</p>
              ) : null}
              <EventContentPanel eyebrow="申請した内容" heading={request.content.title} content={request.content}
                holdingState={null} idPrefix="request" />
            </div>
            <section className={myStyles.summary} aria-labelledby={reviewSummaryId}>
              <h2 id={reviewSummaryId} className={myStyles.panelTitle} tabIndex={-1}>審査状況</h2>
              <dl className={myStyles.summaryList}>
                <div><dt>申請日時</dt><dd><DateTime value={request.submittedAt} /></dd></div>
                {request.decidedAt ? <div><dt>審査日時</dt><dd><DateTime value={request.decidedAt} /></dd></div> : null}
                {request.decisionReason ? (
                  <div>
                    <dt>{request.status === "rejected" ? "却下理由" : "審査の理由"}</dt>
                    <dd className={myStyles.preserveLines}>{request.decisionReason}</dd>
                  </div>
                ) : null}
                {request.withdrawalReason ? (
                  <div><dt>取り下げ理由</dt><dd className={myStyles.preserveLines}>{request.withdrawalReason}</dd></div>
                ) : null}
              </dl>
              {request.status === "pending" ? (
                <p className={myStyles.summaryLead}>{request.kind !== "edit"
                  ? "承認されるまで、このイベントは公開されません。"
                  : hidden ? hiddenEditNotice : "承認されるまでは、現在の公開内容が表示されます。"}</p>
              ) : null}
              <div className={myStyles.summaryActions}>
                {canEdit ? (
                  <Link className={buttonClassName({})} href={myEventEditHref(id, position, request.id)}>申請内容を修正する</Link>
                ) : null}
                {canResubmit ? (
                  <Link className={buttonClassName({})} href={myEventEditHref(id, position, request.id)}>修正して再申請する</Link>
                ) : null}
                {canWithdraw ? (
                  <WithdrawEventRequest key={`${request.id}:${request.version}`} requestId={request.id}
                    version={request.version} subject={request.content.title} doneFocusId={reviewSummaryId} />
                ) : null}
              </div>
            </section>
          </div>
        </div>
      </>
    );
  }

  const history = await readOwned(() => readForScreen((db) => {
    const query = new URL("http://app/requests");
    if (requestCursor) query.searchParams.set("cursor", requestCursor);
    return listMyEventRequests(db, viewer, id, parseEventRequestQuery(query), referenceTime);
  })).catch((error: unknown) => {
    if (error instanceof ApiError && (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")) return null;
    throw error;
  });
  const nextCursor = history?.page.nextCursor;
  const content = event.publicContent;
  // 未公開の本体は最新の申請版を表示する。審査待ちでない（却下・取り下げ済み）ときは「申請中」と表示しない。
  const contentLabel = event.publicationState !== "unpublished"
    ? (hidden ? "公開版の内容（非表示中）" : "公開中の内容")
    : event.pendingRequest ? "申請中の内容（未公開）" : "最新の申請内容（未公開）";

  return (
    <>
      <PageHeader label="MY EVENTS" title={title}
        description={<span className={myStyles.headerBadges}>
          <ManagedEventBadges publicationState={event.publicationState} holdingState={event.holdingState}
            reviewStatus={event.pendingRequest ? "pending" : null}
            needsDateCorrection={Boolean(event.pendingRequest?.needsDateCorrection)} />
        </span>}
        back={<BackLink href={listHref}>自分のイベントへ</BackLink>}
        actions={<>
          <a className={cx(buttonClassName({ variant: "secondary" }), myStyles.historyJump)} href={`#${eventHistoryId}`}>申請履歴へ</a>
          {event.publicationState === "public" ? (
            <Link className={buttonClassName({ variant: "secondary" })} href={`/events/${encodeURIComponent(id)}`}>公開ページを見る</Link>
          ) : null}
          {event.capabilities.canEdit ? (
            <Link className={buttonClassName({})} href={myEventEditHref(id, position)}>編集する</Link>
          ) : null}
        </>} />
      <div className={myStyles.page}>
        <div className={myStyles.detailGrid}>
          <div className={myStyles.detailMain}>
            <p className={eventStyles.originNote}>区分：{originLabels[event.originKind]}</p>
            {hidden ? <p className={myStyles.note}>管理者により非表示になっています。一般の一覧・詳細には表示されません。</p> : null}
            {event.holdingState === "cancelled" ? (
              <section className={eventStyles.cancelledPanel} aria-labelledby={cancelledHeadingId}>
                <h2 id={cancelledHeadingId} tabIndex={-1}>このイベントは開催中止になりました</h2>
                <p>中止したイベントは再開できず、内容と中止理由も変更できません。</p>
                {event.cancellationReason ? <p>中止理由：{event.cancellationReason}</p> : null}
              </section>
            ) : event.holdingState === "ended" ? (
              <p className={eventStyles.endedPanel}>このイベントは開催終了しました。内容の編集や中止はできません。</p>
            ) : null}
            {event.pendingRequest ? (
              <p className={myStyles.note}>
                {event.pendingRequest.kind !== "edit"
                  ? "新規申請を審査中です。承認されると公開されます。"
                  : hidden
                    ? `編集申請を審査中です。${hiddenEditNotice}`
                    : "編集申請を審査中です。承認されるまでは、現在の公開内容が表示されます。"}
                {" "}
                <Link href={myEventHref({ eventId: id, requestId: event.pendingRequest.id }, position)}>申請の詳細を見る</Link>
              </p>
            ) : null}
            {content ? (
              <EventContentPanel heading={contentLabel} content={content} holdingState={event.holdingState} idPrefix="managed" />
            ) : null}
            {event.capabilities.canCancel ? (
              <div className={myStyles.removeArea}>
                <CancelEvent key={`${event.id}:${event.version}`} eventId={event.id} version={event.version}
                  subject={title} hasPendingEdit={event.pendingRequest?.kind === "edit"} doneFocusId={cancelledHeadingId} />
              </div>
            ) : null}
          </div>
          <EventRequestHistory eventId={id} items={history?.data.items ?? []} historyError={!history}
            position={position} requestCursor={requestCursor}
            firstPageHref={requestCursor ? myEventHref({ eventId: id }, position) : undefined}
            nextPageHref={nextCursor ? myEventHref({ eventId: id, requestCursor: nextCursor }, position) : null} />
        </div>
      </div>
    </>
  );
}

export default async function MyEventsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell } = await requireAppScreen("/me/events", params);
  const position = myEventListPosition(params);
  // 開催終了の期限同期（pending 編集申請の自動取り下げ）を、表示の読み取りより先に別のトランザクションで確定する。
  // 詳細ビューでは表示するイベントだけ、一覧では本人のイベントを同期する。
  const eventId = uuid.safeParse(params.event);
  await readForScreen((db) => withdrawRequestsOfEndedEvents(db, {
    authorId: viewer.userId, eventId: eventId.success ? eventId.data : undefined,
  }));
  return (
    <AppShell viewer={shell} bleed>
      {params.event === undefined && params.request === undefined && params.requestCursor === undefined
        ? <EventList viewer={viewer} params={params} />
        : <EventDetails viewer={viewer} params={params} position={position} />}
    </AppShell>
  );
}
