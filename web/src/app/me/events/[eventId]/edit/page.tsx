import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { readForScreen } from "@/db/screen-read";
import { loadEditableEvent } from "@/events/event-edit";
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

/** EV-03 公開後編集。本人の公開済みイベントだけを対象とし、強制非表示中も終了前なら編集できる。 */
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
            <Link className={formStyles.secondaryButton} href={cancelHref}>戻る</Link>
          </>
        )}
      </div>
    </AppShell>
  );
}
