import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import { readAdmin } from "@/auth/admin";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { readForScreen } from "@/db/screen-read";
import { loadAdminEvent, loadAdminEventRequest } from "@/events/admin";
import type { EventReviewRequest, ManagedEvent } from "@/events/my-events";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";
import { EventContentDetails } from "../../../events/event-content";
import { statusBadgeClassName } from "@/components/ui";
import styles from "../../admin.module.css";
import { formatDateTime } from "../../labels";
import { EventAction } from "../event-action";
import {
  holdingBadge, holdingLabels, originLabels, publicationBadge, publicationLabels, requestKindLabels, reviewBadge,
  reviewLabels,
} from "../labels";
import { htmlDateTime } from "@/app/html-date-time";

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

function Review({ request, viewerId }: { request: EventReviewRequest; viewerId: string }) {
  const blocked = reviewBlockedMessage(request, viewerId);
  return (
    <section className={styles.operationCard} aria-label="申請の内容">
      <h2 className={styles.sectionTitle}>{request.content.title}</h2>
      <p className={styles.badges}>
        <span className={reviewBadge[request.status]}>{reviewLabels[request.status]}</span>
        {request.needsDateCorrection ? <span className={statusBadgeClassName("danger")}>要開催日修正</span> : null}
      </p>
      <dl className={styles.details}>
        <div><dt>申請種別</dt><dd>{requestKindLabels[request.kind]}</dd></div>
        <div><dt>申請者</dt><dd>{request.applicant.displayName}</dd></div>
        <div><dt>申請日時</dt><dd><time dateTime={htmlDateTime(request.submittedAt)}>{formatDateTime(request.submittedAt)}</time></dd></div>
        {request.decidedAt ? <div><dt>審査日時</dt><dd><time dateTime={htmlDateTime(request.decidedAt)}>{formatDateTime(request.decidedAt)}</time></dd></div> : null}
        {request.decisionReason ? <div><dt>却下の理由</dt><dd className={styles.multiline}>{request.decisionReason}</dd></div> : null}
        {request.withdrawalReason ? <div><dt>取り下げの理由</dt><dd className={styles.multiline}>{request.withdrawalReason}</dd></div> : null}
      </dl>
      <EventContentDetails content={request.content} holdingState={null} idPrefix="request" />
      {blocked ? <p className={styles.text}>{blocked}</p> : null}
      <EventAction key={request.id} id={request.id} version={request.version}
        action={request.capabilities.canReview ? "review" : null} />
      {request.status === "approved" || request.kind === "edit" ? <p className={styles.links}>
        <Link href={`/admin/events/${request.resourceId}`}>公開管理の詳細へ</Link>
      </p> : null}
    </section>
  );
}

function Publication({ event }: { event: ManagedEvent }) {
  const content = event.publicContent;
  if (!content) return null;
  const action = event.capabilities.canHide ? "hidden" : event.capabilities.canRestore ? "public" : null;
  return (
    <section className={styles.operationCard} aria-label="公開管理の詳細">
      <h2 className={styles.sectionTitle}>{content.title}</h2>
      <p className={styles.badges}>
        <span className={publicationBadge[event.publicationState]}>{publicationLabels[event.publicationState]}</span>
        {event.holdingState ? (
          <span className={holdingBadge[event.holdingState]}>{holdingLabels[event.holdingState]}</span>
        ) : null}
      </p>
      <dl className={styles.details}>
        <div><dt>主催区分</dt><dd>{originLabels[event.originKind]}</dd></div>
        <div><dt>主催者</dt><dd>{event.author.displayName}</dd></div>
        {event.cancellationReason ? <div><dt>中止の理由</dt><dd className={styles.multiline}>{event.cancellationReason}</dd></div> : null}
      </dl>
      <EventContentDetails content={content} holdingState={event.holdingState} />
      {event.pendingRequest ? <p className={styles.links}>
        <Link href={`/admin/events/${event.id}?request=${event.pendingRequest.id}`}>承認待ちの編集申請へ</Link>
      </p> : null}
      {event.holdingState === "cancelled" || event.holdingState === "ended" ? (
        <p className={styles.text}>強制非表示・復元をしても、開催終了・中止の状態は変わりません。</p>
      ) : null}
      {!action && event.originKind === "staff" ? <p className={styles.text}>学校職員が主催するイベントの公開状態は、学校管理者だけが変更できます。</p> : null}
      <EventAction key={event.id} id={event.id} version={event.version} action={action} />
    </section>
  );
}

export default async function AdminEventPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const [{ eventId }, query] = await Promise.all([params, searchParams]);
  const { viewer, shell, access } = await requireAdminScreen("any", `/admin/events/${eventId}`, query);
  if (access === "denied") return <AppShell viewer={shell}><AdminAccessDenied /></AppShell>;
  if (!uuid.safeParse(eventId).success) notFound();

  const isReview = query.request !== undefined;
  const requestId = isReview ? uuid.safeParse(query.request) : null;
  if (requestId?.success === false) notFound();
  const detail = await readForScreen<EventReviewRequest | ManagedEvent>(async (db) => {
    // 開催終了の期限同期を、読み取りとは別のトランザクションで先に確定する。
    await withdrawRequestsOfEndedEvents(db, { eventId });
    const referenceTime = new Date();
    return readAdmin<EventReviewRequest | ManagedEvent>(db, viewer.userId, (tx, current) => requestId
      ? loadAdminEventRequest(tx, current, requestId.data, referenceTime, eventId)
      : loadAdminEvent(tx, current, eventId, referenceTime));
  }).catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
  return (
    <AppShell viewer={shell}>
      <div className={styles.page}>
        <p className={styles.links}>
          <Link href={isReview ? "/admin/events" : "/admin/events?view=publication"}>
            {isReview ? "審査一覧へ" : "公開管理一覧へ"}
          </Link>
        </p>
        <h1 className={styles.title}>{isReview ? "イベントの申請詳細" : "イベントの公開管理"}</h1>
        {"resourceId" in detail ? <Review request={detail} viewerId={viewer.userId} />
          : <Publication event={detail} />}
      </div>
    </AppShell>
  );
}
