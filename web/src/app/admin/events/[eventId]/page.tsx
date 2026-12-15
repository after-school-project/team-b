import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import { HoldingBadge } from "@/app/events/event-parts";
import { EventContentPanel } from "@/app/me/events/my-event-parts";
import myStyles from "@/app/me/notices/my-notices.module.css";
import { NoticeDate } from "@/app/notices/components";
import { readAdmin } from "@/auth/admin";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { loadAdminEvent, loadAdminEventRequestScreen } from "@/events/admin";
import type { EventReviewRequest, ManagedEvent } from "@/events/my-events";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";
import { AdminDetail, AdminHeader } from "../../admin-parts";
import { ContentAction } from "../../content-action";
import styles from "../../review.module.css";
import { originLabels, publicationBadges, requestKindLabels, reviewBadges } from "../labels";

export const metadata: Metadata = { title: "イベントの管理詳細" };

/** 審査できない pending の申請の理由。自己審査・要開催日修正・公開本体の終了／中止の順に示す。 */
function reviewBlockedMessage(request: EventReviewRequest, viewerId: string) {
  if (request.status !== "pending" || request.capabilities.canReview) return null;
  if (request.applicant.userId === viewerId) return "自分の申請は審査できません。";
  if (request.needsDateCorrection) {
    return "開催日が過ぎています。申請者が開催日を当日以降へ修正するまで、承認・却下できません。";
  }
  return "イベントが終了または中止したため、この申請は審査できません。";
}

/** 申請詳細（AD-07。docs/DESIGN.md §9.14）。左に申請した内容、右に審査。 */
function Review({ request, originKind, publicationState, viewerId }: {
  request: EventReviewRequest;
  originKind: ManagedEvent["originKind"];
  publicationState: ManagedEvent["publicationState"];
  viewerId: string;
}) {
  const blocked = reviewBlockedMessage(request, viewerId);
  return (
    <>
      <AdminHeader label="REVIEW" title={requestKindLabels[request.kind]} backHref="/admin/events" backLabel="審査一覧へ" badges={<>
        <StatusBadge tone={reviewBadges[request.status].tone}>{reviewBadges[request.status].text}</StatusBadge>
        {request.needsDateCorrection ? <StatusBadge tone="danger">要開催日修正</StatusBadge> : null}
        <StatusBadge tone="info">{originLabels[originKind]}</StatusBadge>
      </>} />
      <AdminDetail sideTitle="審査" side={<>
        <dl className={myStyles.summaryList}>
          <div><dt>申請者</dt><dd>{request.applicant.displayName}（{originLabels[originKind]}）</dd></div>
          <div><dt>申請日時</dt><dd><NoticeDate value={request.submittedAt} detailed /></dd></div>
          {request.decidedAt ? <div><dt>審査日時</dt><dd><NoticeDate value={request.decidedAt} detailed /></dd></div> : null}
          {/* 審査の間に変わることがあるため、承認した後は読み直した公開状態を示す。 */}
          {request.status === "approved" ? (
            <div><dt>今の公開状態</dt><dd>{publicationBadges[publicationState].text}</dd></div>
          ) : null}
          {request.decisionReason ? (
            <div><dt>却下の理由</dt><dd className={myStyles.preserveLines}>{request.decisionReason}</dd></div>
          ) : null}
          {request.withdrawalReason ? (
            <div><dt>取り下げの理由</dt><dd className={myStyles.preserveLines}>{request.withdrawalReason}</dd></div>
          ) : null}
        </dl>
        <ContentAction key={request.id} target="event" id={request.id} version={request.version}
          action={request.capabilities.canReview ? "review" : null}>
          {blocked ? <p className={styles.blocked}>{blocked}</p> : null}
        </ContentAction>
        {request.status === "approved" || request.kind === "edit" ? (
          <p className={styles.sideLink}><Link href={`/admin/events/${request.resourceId}`}>公開管理の詳細へ</Link></p>
        ) : null}
      </>}>
        {request.status === "pending" && request.kind === "edit" ? (
          <p className={myStyles.note}>
            {"編集申請です。承認すると、イベントの内容がこの申請に置き換わります。承認するまで今の内容は変わりません。"
              + "承認しても公開状態は変わりません。強制非表示中の場合は、公開状態に戻すまで公開されません。"}
          </p>
        ) : null}
        <EventContentPanel eyebrow={request.kind === "edit" ? "変更後の内容" : "申請した内容"} heading={request.content.title}
          content={request.content} holdingState={null} idPrefix="request" />
      </AdminDetail>
    </>
  );
}

/** 公開管理の詳細（AD-07）。左に公開中の内容、右に公開管理（強制非表示・復元）。 */
function Publication({ event }: { event: ManagedEvent }) {
  const content = event.publicContent;
  if (!content) return null;
  const action = event.capabilities.canHide ? "hidden" : event.capabilities.canRestore ? "public" : null;
  return (
    <>
      <AdminHeader label="EVENTS" title={content.title} backHref="/admin/events?view=publication" backLabel="公開管理一覧へ" badges={<>
        <StatusBadge tone={publicationBadges[event.publicationState].tone}>{publicationBadges[event.publicationState].text}</StatusBadge>
        {event.holdingState ? <HoldingBadge state={event.holdingState} /> : null}
      </>} />
      <AdminDetail sideTitle="公開管理" side={<>
        <dl className={myStyles.summaryList}>
          <div><dt>主催区分</dt><dd>{originLabels[event.originKind]}</dd></div>
          <div><dt>主催者</dt><dd>{event.author.displayName}</dd></div>
          {event.cancellationReason ? (
            <div><dt>中止の理由</dt><dd className={myStyles.preserveLines}>{event.cancellationReason}</dd></div>
          ) : null}
        </dl>
        <ContentAction key={event.id} target="event" id={event.id} version={event.version} action={action}>
          {event.holdingState === "cancelled" || event.holdingState === "ended" ? (
            <p className={styles.blocked}>強制非表示・復元をしても、開催終了・中止の状態は変わりません。</p>
          ) : null}
          {!action && event.originKind === "staff" ? (
            <p className={styles.blocked}>学校職員が主催するイベントの公開状態は、学校管理者だけが変更できます。</p>
          ) : null}
        </ContentAction>
      </>}>
        {event.pendingRequest ? (
          <p className={myStyles.note}>
            承認待ちの編集申請があります。{" "}
            <Link href={`/admin/events/${event.id}?request=${event.pendingRequest.id}`}>承認待ちの編集申請へ</Link>
          </p>
        ) : null}
        <EventContentPanel heading={event.publicationState === "hidden" ? "強制非表示中の内容" : "公開中の内容"}
          content={content} holdingState={event.holdingState} idPrefix="managed" />
      </AdminDetail>
    </>
  );
}

export default async function AdminEventPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const [{ eventId }, query] = await Promise.all([params, searchParams]);
  const { viewer, shell, access } = await requireAdminScreen("any", `/admin/events/${eventId}`, query);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  if (!uuid.safeParse(eventId).success) notFound();

  const requestId = query.request === undefined ? null : uuid.safeParse(query.request);
  if (requestId?.success === false) notFound();
  const screen = await readForScreen(async (db) => {
    // 開催終了の期限同期を、読み取りとは別のトランザクションで先に確定する。
    await withdrawRequestsOfEndedEvents(db, { eventId });
    const referenceTime = new Date();
    return readAdmin(db, viewer.userId, async (tx, current) => requestId
      ? <Review {...await loadAdminEventRequestScreen(tx, current, requestId.data, referenceTime, eventId)} viewerId={viewer.userId} />
      : <Publication event={await loadAdminEvent(tx, current, eventId, referenceTime)} />);
  }).catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
  return <AppShell viewer={shell} bleed>{screen}</AppShell>;
}
