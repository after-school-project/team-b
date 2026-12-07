import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import type { Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { EmptyState } from "@/components/feedback/StateMessage";
import { fieldClassName, Select } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import type { HoldingState } from "@/events/holding-state";
import {
  listMyEventRequests, loadMyEvent, loadMyEventRequest, myEventStates, parseEventRequestQuery, parseMyEventQuery,
  searchMyEvents, type ManagedEventListItem,
} from "@/events/my-events";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";
import type { RequestSummary } from "@/notices/notices";
import { EventContentDetails } from "@/app/events/event-content";
import { formatEventDateTime, holdingLabels, htmlDateTime, originLabels } from "@/app/events/labels";
import { myEventEditHref, myEventHref, myEventListPosition } from "@/app/events/my-event-links";
import eventStyles from "@/app/events/page.module.css";
import styles from "./page.module.css";
import { CancelEvent } from "./cancel-event";
import { WithdrawEventRequest } from "./withdraw-request";

export const metadata: Metadata = { title: "自分のイベント" };

const publicationBadges = {
  unpublished: { text: "未公開", tone: "neutral" },
  public: { text: "公開中", tone: "success" },
  hidden: { text: "管理者により非表示", tone: "warning" },
} satisfies Record<ManagedEventListItem["publicationState"], { text: string; tone: string }>;

const holdingBadges = {
  scheduled: { text: holdingLabels.scheduled, tone: "info" },
  ended: { text: holdingLabels.ended, tone: "neutral" },
  cancelled: { text: holdingLabels.cancelled, tone: "danger" },
} satisfies Record<HoldingState, { text: string; tone: string }>;

const reviewBadges = {
  pending: { text: "審査中", tone: "warning" },
  approved: { text: "承認済み", tone: "success" },
  rejected: { text: "却下", tone: "danger" },
  withdrawn: { text: "取り下げ済み", tone: "neutral" },
} satisfies Record<RequestSummary["status"], { text: string; tone: string }>;

const stateLabels = {
  all: "すべて",
  pending: reviewBadges.pending.text,
  rejected: reviewBadges.rejected.text,
  withdrawn: reviewBadges.withdrawn.text,
  scheduled: holdingLabels.scheduled,
  ended: holdingLabels.ended,
  cancelled: holdingLabels.cancelled,
} satisfies Record<(typeof myEventStates)[number], string>;

const requestKinds = { new: "新規申請", edit: "編集申請" } satisfies Record<RequestSummary["kind"], string>;

const dateCorrectionBadge = { text: "開催日の修正が必要", tone: "danger" };
// 承認で公開版を切り替えても強制非表示は解除しない（API設計書 §11・§17）。
const hiddenEditNotice = "承認されても、管理者が非表示を解除するまで一般の一覧・詳細には表示されません。";

function Badge({ text, tone }: { text: string; tone: string }) {
  return <span className={styles.badge} data-tone={tone}>{text}</span>;
}

function DateTime({ value }: { value: string }) {
  return <time dateTime={htmlDateTime(value)}>{formatEventDateTime(value)}</time>;
}

function Breadcrumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="パンくず" className={eventStyles.breadcrumbs}>
      <ol>
        {items.map(({ label, href }, index) => (
          <li key={index}>{href ? <Link href={href}>{label}</Link> : <span aria-current="page">{label}</span>}</li>
        ))}
      </ol>
    </nav>
  );
}

function Pager({ firstHref, nextHref, label, children }: {
  firstHref?: string; nextHref?: string | null; label: string; children: ReactNode;
}) {
  if (!firstHref && !nextHref) return null;
  return (
    <nav aria-label={label} className={eventStyles.actions}>
      {firstHref ? <Link className={eventStyles.secondary} href={firstHref}>最初のページを表示</Link> : null}
      {nextHref ? <Link className={eventStyles.secondary} href={nextHref}>{children}</Link> : null}
    </nav>
  );
}

function hasUnknownParameters(params: ScreenSearchParams, allowed: readonly string[]) {
  return Object.entries(params).some(([key, value]) => !allowed.includes(key) || Array.isArray(value));
}

function readOwned<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
}

/** EV-04 一覧。状態フィルター・並び替え・ページング。キーワード検索はない（機能要件 EV-18）。 */
async function EventList({ viewer, params, position }: {
  viewer: Viewer; params: ScreenSearchParams; position: URLSearchParams;
}) {
  let result: Awaited<ReturnType<typeof searchMyEvents>> | undefined;
  let errorCode: string | undefined = hasUnknownParameters(params, ["state", "sort", "cursor"]) ? "BAD_REQUEST" : undefined;
  if (!errorCode) {
    try {
      const query = parseMyEventQuery(new URL(myEventHref({}, position), "http://app"));
      const referenceTime = new Date();
      result = await readForScreen((db) => db.transaction((tx) => searchMyEvents(tx, viewer, query, referenceTime), {
        isolationLevel: "repeatable read", accessMode: "read only",
      }));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      errorCode = error.code;
    }
  }

  const firstPage = new URLSearchParams(position);
  firstPage.delete("cursor");
  const nextPage = new URLSearchParams(firstPage);
  if (result?.page.nextCursor) nextPage.set("cursor", result.page.nextCursor);

  return (
    <>
      <div className={eventStyles.heading}>
        <h1 className={eventStyles.title}>自分のイベント</h1>
        {viewer.profileState === "public" ? <Link className={eventStyles.primary} href="/events/new">イベントを作成</Link> : null}
      </div>
      <form key={firstPage.toString()} action="/me/events" method="get" aria-label="自分のイベントの絞り込み" className={eventStyles.panel}>
        <div className={eventStyles.selects}>
          <label className={fieldClassName({ className: eventStyles.filterLabel })}>状態
            <Select name="state" defaultValue={position.get("state") ?? "all"}>
              {myEventStates.map((state) => <option key={state} value={state}>{stateLabels[state]}</option>)}
            </Select>
          </label>
          <label className={fieldClassName({ className: eventStyles.filterLabel })}>並び順
            <Select name="sort" defaultValue={position.get("sort") ?? "created_desc"}>
              <option value="created_desc">登録日時が新しい順</option>
              <option value="starts_asc">開催日時が近い順</option>
            </Select>
          </label>
        </div>
        <div className={eventStyles.actions}>
          <button type="submit" className={eventStyles.primary}>表示する</button>
        </div>
      </form>

      {errorCode ? (
        <div role="alert" className={eventStyles.warning}>
          <p>{errorCode === "INVALID_CURSOR" ? "一覧の続きを表示できませんでした。" : "一覧の条件を確認してください。"}</p>
          <Link href="/me/events">一覧を開き直す</Link>
        </div>
      ) : null}
      {result && (
        <section aria-labelledby="my-event-results" className={eventStyles.section}>
          <h2 id="my-event-results">イベント {result.page.totalCount}件</h2>
          {result.data.items.length === 0 ? (
            <EmptyState headingLevel={3} title={position.has("cursor") && result.page.totalCount > 0
              ? "一覧が変わったため、この続きに表示できるイベントはありません。"
              : "条件に合うイベントはありません。"} />
          ) : (
            <ul className={eventStyles.list}>
              {result.data.items.map((item) => (
                <li key={item.id} className={eventStyles.panel}>
                  <div className={styles.badges}>
                    <Badge {...publicationBadges[item.publicationState]} />
                    {item.holdingState ? <Badge {...holdingBadges[item.holdingState]} /> : null}
                    {item.latestRequestStatus ? <Badge {...reviewBadges[item.latestRequestStatus]} /> : null}
                    {item.pendingRequest?.needsDateCorrection ? <Badge {...dateCorrectionBadge} /> : null}
                  </div>
                  <h3><Link href={myEventHref({ eventId: item.id }, position)}>{item.title}</Link></h3>
                  <p className={eventStyles.meta}>開始 <DateTime value={item.startsAt} />（日本時間）</p>
                </li>
              ))}
            </ul>
          )}
          <Pager label="自分のイベント一覧のページ"
            firstHref={position.has("cursor") ? myEventHref({}, firstPage) : undefined}
            nextHref={result.page.nextCursor ? myEventHref({}, nextPage) : null}>
            次の{result.page.limit}件を表示
          </Pager>
        </section>
      )}
    </>
  );
}

/** EV-04 の詳細ビューと、その中の EV-05 申請詳細。どちらも本人のイベントだけを表示し、それ以外は404。 */
async function EventDetails({ viewer, params, position }: {
  viewer: Viewer; params: ScreenSearchParams; position: URLSearchParams;
}) {
  if (hasUnknownParameters(params, ["event", "request", "requestCursor", "state", "sort", "cursor"])) notFound();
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
  const listCrumb = { label: "自分のイベント", href: myEventHref({}, position) };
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
        <Breadcrumbs items={[listCrumb, { label: title, href: detailHref }, { label: requestKinds[request.kind] }]} />
        <header className={eventStyles.section}>
          <div className={styles.badges}>
            <Badge {...reviewBadges[request.status]} />
            {request.needsDateCorrection ? <Badge {...dateCorrectionBadge} /> : null}
          </div>
          <h1 className={eventStyles.title}>{requestKinds[request.kind]}</h1>
        </header>
        {request.needsDateCorrection ? (
          <p className={eventStyles.warning}>開始日が過ぎています。開始日を今日以降に修正するまで、この申請は審査されません。</p>
        ) : null}
        {request.status === "withdrawn" ? (
          <p className={eventStyles.notice}>取り下げた申請は閲覧のみできます。再開やコピーはできません。</p>
        ) : null}
        <section aria-labelledby="review-summary" className={eventStyles.panel}>
          <h2 id="review-summary" className={eventStyles.subheading}>審査状況</h2>
          <dl className={styles.summary}>
            <div><dt>申請日時</dt><dd><DateTime value={request.submittedAt} /></dd></div>
            {request.decidedAt ? <div><dt>審査日時</dt><dd><DateTime value={request.decidedAt} /></dd></div> : null}
            {request.decisionReason ? (
              <div><dt>{request.status === "rejected" ? "却下理由" : "審査の理由"}</dt><dd className={eventStyles.preWrap}>{request.decisionReason}</dd></div>
            ) : null}
            {request.withdrawalReason ? (
              <div><dt>取り下げ理由</dt><dd className={eventStyles.preWrap}>{request.withdrawalReason}</dd></div>
            ) : null}
          </dl>
          {request.status === "pending" ? (
            <p>{request.kind !== "edit"
              ? "承認されるまで、このイベントは公開されません。"
              : hidden ? hiddenEditNotice : "承認されるまでは、現在の公開内容が表示されます。"}</p>
          ) : null}
          {canEdit || canWithdraw || canResubmit ? (
            <div className={eventStyles.actions}>
              {canEdit ? (
                <Link className={eventStyles.primary} href={myEventEditHref(id, position, request.id)}>申請内容を修正する</Link>
              ) : null}
              {canResubmit ? (
                <Link className={eventStyles.primary} href={myEventEditHref(id, position, request.id)}>修正して再申請する</Link>
              ) : null}
              {canWithdraw ? (
                <WithdrawEventRequest key={`${request.id}:${request.version}`} requestId={request.id}
                  version={request.version} subject={request.content.title} />
              ) : null}
            </div>
          ) : null}
        </section>
        <article aria-labelledby="request-content" className={eventStyles.panel}>
          <header className={eventStyles.section}>
            <p className={eventStyles.meta}>申請した内容</p>
            <h2 id="request-content" className={eventStyles.subheading}>{request.content.title}</h2>
          </header>
          <EventContentDetails content={request.content} holdingState={null} idPrefix="request" />
        </article>
        <Link className={eventStyles.secondary} href={detailHref}>イベントの詳細へ戻る</Link>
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
      <Breadcrumbs items={[listCrumb, { label: title }]} />
      <header className={eventStyles.section}>
        <div className={styles.badges}>
          <Badge {...publicationBadges[event.publicationState]} />
          {event.holdingState ? <Badge {...holdingBadges[event.holdingState]} /> : null}
          {event.pendingRequest ? <Badge {...reviewBadges.pending} /> : null}
          {event.pendingRequest?.needsDateCorrection ? <Badge {...dateCorrectionBadge} /> : null}
        </div>
        <h1 className={eventStyles.title}>{title}</h1>
        <p className={eventStyles.meta}>区分：{originLabels[event.originKind]}</p>
        <div className={eventStyles.actions}>
          {event.publicationState === "public" ? (
            <Link className={eventStyles.secondary} href={`/events/${encodeURIComponent(id)}`}>公開ページを見る</Link>
          ) : null}
          {event.capabilities.canEdit ? (
            <Link className={eventStyles.primary} href={myEventEditHref(id, position)}>編集する</Link>
          ) : null}
          {event.capabilities.canCancel ? (
            <CancelEvent key={`${event.id}:${event.version}`} eventId={event.id} version={event.version}
              subject={title} hasPendingEdit={event.pendingRequest?.kind === "edit"} />
          ) : null}
        </div>
      </header>

      {event.publicationState === "hidden" ? (
        <p className={eventStyles.warning}>管理者により非表示になっています。一般の一覧・詳細には表示されません。</p>
      ) : null}
      {event.holdingState === "cancelled" ? (
        <section aria-labelledby="event-cancelled" className={eventStyles.warning}>
          <h2 id="event-cancelled" className={eventStyles.subheading}>このイベントは開催中止になりました</h2>
          <p>中止したイベントは再開できず、内容と中止理由も変更できません。</p>
          {event.cancellationReason ? <p className={eventStyles.preWrap}>中止理由：{event.cancellationReason}</p> : null}
        </section>
      ) : event.holdingState === "ended" ? (
        <p className={eventStyles.notice}>このイベントは開催終了しました。内容の編集や中止はできません。</p>
      ) : null}
      {event.pendingRequest ? (
        <p className={eventStyles.notice}>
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
        <article aria-labelledby="managed-content" className={eventStyles.panel}>
          <h2 id="managed-content" className={eventStyles.subheading}>{contentLabel}</h2>
          <EventContentDetails content={content} holdingState={event.holdingState} />
        </article>
      ) : null}

      <section aria-labelledby="event-history" className={eventStyles.section}>
        <h2 id="event-history" className={eventStyles.subheading}>申請履歴</h2>
        {!history ? (
          <p role="alert" className={eventStyles.warning}>申請履歴の続きを表示できませんでした。最初のページから確認してください。</p>
        ) : history.data.items.length === 0 ? (
          <p className={eventStyles.meta}>申請履歴はありません。</p>
        ) : (
          <ol className={styles.history}>
            {history.data.items.map((item) => (
              <li key={item.id}>
                <Link className={styles.historyLink} href={myEventHref({ eventId: id, requestId: item.id, requestCursor }, position)}>
                  <span className={styles.badges}>
                    <strong>{requestKinds[item.kind]}</strong>
                    <Badge {...reviewBadges[item.status]} />
                    {item.needsDateCorrection ? <Badge {...dateCorrectionBadge} /> : null}
                  </span>
                  <span className={eventStyles.meta}>受付 <DateTime value={item.submittedAt} /></span>
                </Link>
              </li>
            ))}
          </ol>
        )}
        <Pager label="申請履歴のページ"
          firstHref={requestCursor ? myEventHref({ eventId: id }, position) : undefined}
          nextHref={nextCursor ? myEventHref({ eventId: id, requestCursor: nextCursor }, position) : null}>
          申請履歴の続きを表示
        </Pager>
      </section>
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
    <AppShell viewer={shell}>
      <div className={eventStyles.page}>
        {params.event === undefined && params.request === undefined && params.requestCursor === undefined
          ? <EventList viewer={viewer} params={params} position={position} />
          : <EventDetails viewer={viewer} params={params} position={position} />}
      </div>
    </AppShell>
  );
}
