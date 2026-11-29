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
import { formatEventDateTime, formatLabels, holdingLabels, htmlDateTime, listQueryKeys, originLabels } from "../labels";
import styles from "../page.module.css";

export const metadata: Metadata = { title: "イベント" };

/** 保存時に検証済みだが、表示時も HTTP／HTTPS 以外はリンクにしない。 */
function safeExternalUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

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
  const externalUrl = safeExternalUrl(content.externalUrl);
  const finished = event.holdingState !== "scheduled";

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

          <dl className={styles.details}>
            <div>
              <dt>開始日時</dt>
              <dd><time dateTime={htmlDateTime(content.startsAt)}>{formatEventDateTime(content.startsAt)}</time>（日本時間）</dd>
            </div>
            <div>
              <dt>終了日時</dt>
              <dd>{content.endsAt
                ? <><time dateTime={htmlDateTime(content.endsAt)}>{formatEventDateTime(content.endsAt)}</time>（日本時間）</>
                : "指定なし（開始日の終わりまで）"}</dd>
            </div>
            <div>
              <dt>開催形式</dt>
              <dd>{formatLabels[content.format]}</dd>
            </div>
            {content.venue !== null && (
              <div>
                <dt>開催場所</dt>
                <dd className={styles.preWrap}>{content.venue}</dd>
              </div>
            )}
            {content.participationInfo !== null && (
              <div>
                <dt>参加方法</dt>
                <dd className={styles.preWrap}>{content.participationInfo}</dd>
              </div>
            )}
            {content.externalUrl !== null && (
              <div>
                <dt>外部リンク</dt>
                <dd className={styles.section}>
                  {finished && (
                    <p id="event-external-warning" className={styles.warning}>
                      {event.holdingState === "cancelled" ? "開催中止" : "開催終了"}
                      のイベントです。リンク先の情報が古い、または受付を終了している可能性があります。
                    </p>
                  )}
                  {externalUrl ? (
                    <>
                      <a href={externalUrl} target="_blank" rel="noopener noreferrer"
                        aria-describedby={finished ? "event-external-warning" : undefined}
                        className={styles.externalLink}>
                        {externalUrl}
                      </a>
                      <span className={styles.meta}>外部サイトが新しいタブで開きます。</span>
                    </>
                  ) : <span className={styles.externalLink}>{content.externalUrl}</span>}
                </dd>
              </div>
            )}
          </dl>

          <section aria-labelledby="event-description" className={styles.section}>
            <h2 id="event-description" className={styles.subheading}>内容</h2>
            <p className={styles.preWrap}>{content.description}</p>
          </section>
        </article>
      </div>
    </AppShell>
  );
}
