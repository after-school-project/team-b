import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { readForScreen } from "@/db/screen-read";
import { loadPublicEventForScreen } from "@/events/event-detail";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";
import { EventContentDetails } from "../event-content";
import { formatLabels, holdingLabels, listQueryKeys, originLabels } from "../labels";
import styles from "../page.module.css";

export const metadata: Metadata = { title: "イベント" };

export default async function EventPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { eventId } = await params;
  const search = await searchParams;
  const { shell } = await requireAppScreen(`/events/${encodeURIComponent(eventId)}`, search);
  const parsedId = uuid.safeParse(eventId);
  if (!parsedId.success) notFound();

  let event;
  let authorProfilePublic;
  try {
    // 一般に閲覧できる（強制非表示でない）イベントの期限同期を、表示の読み取りより先に別のトランザクションで確定する。
    await readForScreen((db) => withdrawRequestsOfEndedEvents(db, { eventId: parsedId.data, publicOnly: true }));
    const referenceTime = new Date();
    ({ event, authorProfilePublic } = await readForScreen((db) => loadPublicEventForScreen(db, parsedId.data, referenceTime)));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const position = new URLSearchParams();
  for (const key of listQueryKeys) {
    const value = search[key];
    if (typeof value === "string" && value) position.set(key, value);
  }
  const listHref = position.size ? `/events?${position}` : "/events";
  const { content } = event;

  return (
    <AppShell viewer={shell}>
      <div className={styles.page}>
        <nav aria-label="パンくず" className={styles.breadcrumbs}>
          <ol>
            <li><Link href={listHref}>イベント</Link></li>
            <li><span aria-current="page">詳細</span></li>
          </ol>
        </nav>
        <article className={styles.panel}>
          <header className={styles.section}>
            <p className={styles.meta}>
              <span className={styles.badge}>{holdingLabels[event.holdingState]}</span> {formatLabels[content.format]}
            </p>
            <h1 className={styles.title}>{content.title}</h1>
            <p className={styles.meta}>
              主催：{authorProfilePublic
                ? <Link href={`/users/${encodeURIComponent(event.author.userId)}`}>{event.author.displayName}</Link>
                : event.author.displayName}
              （{originLabels[event.originKind]}）
            </p>
          </header>

          {event.holdingState === "cancelled" && (
            <section aria-labelledby="event-cancelled" className={styles.warning}>
              <h2 id="event-cancelled" className={styles.subheading}>このイベントは開催中止になりました</h2>
              {event.cancellationReason ? <p className={styles.preWrap}>中止理由：{event.cancellationReason}</p> : null}
            </section>
          )}
          {event.holdingState === "ended" && (
            <p className={styles.notice}>このイベントは開催終了しました。</p>
          )}

          <EventContentDetails content={content} holdingState={event.holdingState} />
        </article>
      </div>
    </AppShell>
  );
}
