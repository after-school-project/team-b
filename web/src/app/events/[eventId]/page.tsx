import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon } from "@/components/icons/Icons";
import { Avatar, StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { loadPublicEventForScreen } from "@/events/event-detail";
import { withdrawRequestsOfEndedEvents } from "@/events/request-expiry";
import { EventFacts, EventStamp, HoldingBadge } from "../event-parts";
import { formatLabels, listQueryKeys, originLabels } from "../labels";
import styles from "../events.module.css";

export const metadata: Metadata = { title: "イベント" };

/**
 * EV-02 イベント詳細（docs/DESIGN.md §9.12）。公開版だけを読む。Q&A詳細と同じく白い面を幅いっぱいに敷き、
 * 見出しの横に開催日、見出しの下に開催中止（理由）・開催終了の案内を置く。開催情報は狭い画面では内容の前、
 * 幅960px以上では内容の右に置く。主催者のプロフィールが非表示のときは、名前は出すがプロフィールへのリンクを出さない。
 * 「イベント一覧へ」は、一覧から引き継いだ条件とページの位置へ戻す。
 */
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
    <AppShell viewer={shell} bleed>
      <div className={styles.detailPage}>
        <div className={styles.detailInner}>
          <p className={styles.topBar}>
            <Link className={styles.back} href={listHref}>
              <ArrowLeftIcon size={20} />
              イベント一覧へ
            </Link>
          </p>

          <article aria-labelledby="event-title">
            <header className={styles.detailHeader}>
              <EventStamp startsAt={content.startsAt} holdingState={event.holdingState} />
              <div className={styles.detailHeading}>
                <p className={styles.badges}>
                  <HoldingBadge state={event.holdingState} />
                  <StatusBadge tone="neutral">{formatLabels[content.format]}</StatusBadge>
                </p>
                <h1 id="event-title" className={styles.detailTitle}>{content.title}</h1>
                <div className={styles.byline}>
                  <Avatar name={event.author.displayName} />
                  <p className={styles.bylineText}>
                    {authorProfilePublic ? (
                      <Link className={styles.authorLink} href={`/users/${encodeURIComponent(event.author.userId)}`}>
                        {event.author.displayName}
                      </Link>
                    ) : (
                      <span className={styles.bylineName}>{event.author.displayName}</span>
                    )}
                    <span className={styles.bylineSub}>主催（{originLabels[event.originKind]}）</span>
                  </p>
                </div>
              </div>
            </header>

            {event.holdingState === "cancelled" ? (
              <section className={styles.cancelled} aria-labelledby="event-cancelled">
                <h2 id="event-cancelled">このイベントは開催中止になりました</h2>
                {event.cancellationReason ? <p>中止理由：{event.cancellationReason}</p> : null}
              </section>
            ) : null}
            {event.holdingState === "ended" ? <p className={styles.ended}>このイベントは開催終了しました。</p> : null}

            <div className={styles.detailGrid}>
              <section className={styles.factsCard} aria-labelledby="event-facts">
                <h2 id="event-facts" className={styles.sectionTitle}>開催情報</h2>
                <EventFacts content={content} holdingState={event.holdingState} />
              </section>
              <section className={styles.description} aria-labelledby="event-description">
                <h2 id="event-description" className={styles.sectionTitle}>内容</h2>
                <p className={styles.descriptionBody}>{content.description}</p>
              </section>
            </div>
          </article>
        </div>
      </div>
    </AppShell>
  );
}
