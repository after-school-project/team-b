import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import type { Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { readForScreen } from "@/db/screen-read";
import { buttonClassName } from "@/components/ui";
import { loadEditableEvent } from "@/events/event-edit";
import { loadMyEvent, loadMyEventRequest, type EventReviewRequest, type ManagedEvent } from "@/events/my-events";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";
import { EventForm } from "@/app/events/event-form";
import { myEventHref, myEventListPosition } from "@/app/events/my-event-links";
import formStyles from "@/app/events/event-form.module.css";
import styles from "@/app/events/page.module.css";

export const metadata: Metadata = { title: "イベントを編集" };

function blockedReason(event: Awaited<ReturnType<typeof loadEditableEvent>>, profilePublic: boolean) {
  if (event.holdingState === "cancelled") return "開催中止になったイベントは編集できません。";
  if (event.holdingState === "ended") return "開催終了したイベントは編集できません。";
  if (!profilePublic) return "プロフィールが非表示の間は、イベントを編集できません。";
  if (event.hasPendingRequest) return "審査中の申請があるため、新しい編集はできません。";
  return "このイベントは編集できません。";
}

const jstDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" });
const requestKinds = { new: "新規申請", edit: "編集申請" } as const;

function requestBlockedReason(request: EventReviewRequest, event: ManagedEvent, profilePublic: boolean) {
  if (request.status === "withdrawn") return "取り下げた申請は閲覧のみできます。再開やコピーはできません。";
  if (request.status === "approved") return "承認済みの申請は修正できません。";
  if (!profilePublic) return "プロフィールが非表示の間は、申請を修正・再申請できません。";
  if (event.holdingState === "cancelled") return "開催中止になったイベントの申請は修正・再申請できません。";
  if (event.holdingState === "ended") return "開催終了したイベントの申請は修正・再申請できません。";
  if (request.status === "rejected" && event.pendingRequest) return "審査中の申請があるため、再申請できません。";
  if (request.status === "rejected" && request.kind === "new" && event.publicationState !== "unpublished") {
    return "公開済みのイベントでは、新規申請から再申請できません。内容を変える場合はイベントを編集してください。";
  }
  return "この申請は修正・再申請できません。";
}

/**
 * EV-03 の申請中修正（API-EV-09）・却下後の再申請（API-EV-11）。対象の申請は `?request=` で指定し、
 * pending なら修正、却下済みなら再申請のフォームを表示する。可否は API と同じ capabilities で判定する。
 */
async function RequestEditor({ viewer, eventId, requestId, position }: {
  viewer: Viewer; eventId: string; requestId: string; position: URLSearchParams;
}) {
  const referenceTime = new Date();
  let loaded;
  try {
    loaded = await readForScreen((db) => db.transaction(async (tx) => ({
      event: await loadMyEvent(tx, viewer, eventId, referenceTime),
      request: await loadMyEventRequest(tx, viewer, requestId, referenceTime),
    }), { isolationLevel: "repeatable read", accessMode: "read only" }));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const { event, request } = loaded;
  if (request.resourceId !== event.id) notFound();

  const detailHref = myEventHref({ eventId: event.id }, position);
  const requestHref = myEventHref({ eventId: event.id, requestId: request.id }, position);
  // 却下済みは再申請、それ以外（審査中・取り下げ済み・承認済み）は修正として扱い、修正できない状態は案内だけを出す。
  const mode = request.status === "rejected" ? "resubmit" : "modify";
  const allowed = mode === "modify" ? request.capabilities.canEdit : request.capabilities.canResubmit;
  return (
    <div className={formStyles.formPage}>
      <nav aria-label="パンくず" className={styles.breadcrumbs}>
        <ol>
          <li><Link href={myEventHref({}, position)}>自分のイベント</Link></li>
          <li><Link href={detailHref}>{event.publicContent?.title ?? "イベント"}</Link></li>
          <li><Link href={requestHref}>{requestKinds[request.kind]}</Link></li>
          <li><span aria-current="page">{mode === "modify" ? "修正" : "再申請"}</span></li>
        </ol>
      </nav>
      {allowed ? (
        <EventForm key={`${request.id}:${request.version}`} mode={mode} submission="review" eventId={event.id}
          requestId={request.id} expectedVersion={request.version} initialContent={request.content}
          hidden={event.publicationState === "hidden"} cancelHref={requestHref} listPosition={position.toString()}
          minStartsAt={request.kind === "new" ? `${jstDate.format(referenceTime)}T00:00` : undefined} />
      ) : (
        <>
          <h1 className={formStyles.title}>{mode === "modify" ? "申請を修正できません" : "再申請できません"}</h1>
          <p className={formStyles.lead}>{requestBlockedReason(request, event, viewer.profileState === "public")}</p>
          <Link className={buttonClassName({ variant: "secondary", className: formStyles.fitContent })} href={requestHref}>申請詳細へ戻る</Link>
        </>
      )}
    </div>
  );
}

/**
 * EV-03 公開後編集。本人の公開済みイベントだけを対象とし、強制非表示中も終了前なら編集できる。
 * `?request=` を指定した場合は、その申請の申請中修正・却下後の再申請。
 */
export default async function EditEventPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { eventId } = await params;
  const query = await searchParams;
  const { viewer, shell } = await requireAppScreen(`/me/events/${encodeURIComponent(eventId)}/edit`, query);
  // EV-04 から引き継いだ一覧条件。キャンセル・パンくず・保存後の遷移先に付けて戻す。
  const position = myEventListPosition(query);
  const id = uuid.safeParse(eventId);
  if (!id.success) notFound();
  // 開催終了の期限同期（pending 編集申請の自動取り下げ）を、表示の読み取りより先に別のトランザクションで確定する。
  await readForScreen((db) => withdrawRequestsOfEndedEvents(db, { authorId: viewer.userId, eventId: id.data }));

  if (query.request !== undefined) {
    const requestId = uuid.safeParse(query.request);
    if (!requestId.success) notFound();
    return (
      <AppShell viewer={shell}>
        <RequestEditor viewer={viewer} eventId={id.data} requestId={requestId.data} position={position} />
      </AppShell>
    );
  }

  let event;
  try {
    const referenceTime = new Date();
    event = await readForScreen((db) => loadEditableEvent(db, viewer, id.data, referenceTime));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  // 編集の入口は本人一覧（EV-04）の詳細。強制非表示中も本人には表示できる。
  const cancelHref = myEventHref({ eventId: event.id }, position);
  const submission = viewer.baseRole === "staff"
    ? event.publicationState === "hidden" ? "hidden" : "publish"
    : "review";
  return (
    <AppShell viewer={shell}>
      <div className={formStyles.formPage}>
        <nav aria-label="パンくず" className={styles.breadcrumbs}>
          <ol>
            <li><Link href={myEventHref({}, position)}>自分のイベント</Link></li>
            <li><Link href={cancelHref}>{event.content.title}</Link></li>
            <li><span aria-current="page">編集</span></li>
          </ol>
        </nav>
        {event.canEdit ? (
          <EventForm key={`${event.id}:${event.version}`} mode="edit" submission={submission} eventId={event.id}
            expectedVersion={event.version} initialContent={event.content} hidden={event.publicationState === "hidden"}
            cancelHref={cancelHref} listPosition={position.toString()} />
        ) : (
          <>
            <h1 className={formStyles.title}>編集できません</h1>
            <p className={formStyles.lead}>{blockedReason(event, viewer.profileState === "public")}</p>
            <Link className={buttonClassName({ variant: "secondary", className: formStyles.fitContent })} href={cancelHref}>戻る</Link>
          </>
        )}
      </div>
    </AppShell>
  );
}
