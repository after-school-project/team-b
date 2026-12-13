import Link from "next/link";
import type { ReactNode } from "react";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { EmptyState } from "@/components/feedback/StateMessage";
import { StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { readHomeEntries } from "@/home/home";
import { formatEventDateTime, formatLabels, holdingLabels, htmlDateTime } from "./events/labels";
import { NotificationList } from "./notifications/notification-list";
import { formatDateTime, resolutionLabels } from "./questions/labels";
import styles from "./page.module.css";

const noticeOriginLabels = { school: "学校公式", alumni: "卒業生" } as const;

/**
 * GE-01 ホーム。最新Q&A・新着お知らせ・開催予定イベント・直近通知を各5件と、通知の未読件数を表示する。
 * 各領域は対応する一覧と同じ条件で取得し（`readHomeEntries`）、一覧へ「すべて見る」、各項目から詳細へ移動できる。
 * 管理エリアへの導線は、有効な管理権限があるときだけ表示する。
 * 停止中・未認証の利用者は、ページの先頭の共通の入口（`requireAppScreen` → `requireScreenViewer`）で
 * ログイン画面へ送り、ホームの内容・件数を読まない。
 */
export default async function Home({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const { viewer, shell } = await requireAppScreen("/", await searchParams);
  const referenceTime = new Date();
  const home = await readForScreen((db) => db.transaction((tx) => readHomeEntries(tx, viewer, referenceTime), {
    isolationLevel: "repeatable read", accessMode: "read only",
  }));
  // ヘッダーの未読件数は、本文の通知と同じトランザクションで数えた値にそろえる。
  const headerViewer = { ...shell, unreadNotificationCount: home.unreadNotificationCount };

  return (
    <AppShell viewer={headerViewer}>
      <div className={styles.page}>
        <div className={styles.header}>
          <h1 className={styles.title}>ホーム</h1>
          <p className={styles.lead}>学校・在校生・卒業生をつなぐコミュニティの最新情報です。</p>
        </div>

        <div className={styles.sections}>
          <HomeSection id="home-questions" title="最新のQ&A" moreHref="/questions" moreLabel="Q&Aをすべて見る">
            {home.questions.length === 0 ? <EmptyState headingLevel={3} title="まだ質問はありません。" /> : (
              <ul className={styles.list}>
                {home.questions.map((question) => (
                  <li key={question.id} className={styles.item}>
                    <p className={styles.badges}>
                      <StatusBadge tone="info">{question.category.name}</StatusBadge>
                      <StatusBadge tone={question.resolution === "resolved" ? "success" : "warning"}>
                        {resolutionLabels[question.resolution]}
                      </StatusBadge>
                    </p>
                    <h3 className={styles.itemTitle}><Link href={`/questions/${question.id}`}>{question.title}</Link></h3>
                    <p className={styles.meta}>
                      {question.author.displayName}・
                      <time dateTime={htmlDateTime(question.createdAt)}>{formatDateTime(question.createdAt)}</time>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </HomeSection>

          <HomeSection id="home-notices" title="新着のお知らせ" moreHref="/notices" moreLabel="お知らせをすべて見る">
            {home.notices.length === 0 ? <EmptyState headingLevel={3} title="公開中のお知らせはありません。" /> : (
              <ul className={styles.list}>
                {home.notices.map((notice) => (
                  <li key={notice.id} className={styles.item}>
                    <p className={styles.badges}>
                      <StatusBadge tone="info">{noticeOriginLabels[notice.originKind]}</StatusBadge>
                    </p>
                    <h3 className={styles.itemTitle}><Link href={`/notices/${notice.id}`}>{notice.title}</Link></h3>
                    <p className={styles.meta}>
                      {notice.author.displayName}・
                      <time dateTime={htmlDateTime(notice.firstPublishedAt)}>{formatDateTime(notice.firstPublishedAt)}</time>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </HomeSection>

          <HomeSection id="home-events" title="開催予定のイベント" moreHref="/events" moreLabel="イベントをすべて見る">
            {home.events.length === 0 ? <EmptyState headingLevel={3} title="開催予定のイベントはありません。" /> : (
              <ul className={styles.list}>
                {home.events.map((event) => (
                  <li key={event.id} className={styles.item}>
                    <p className={styles.badges}>
                      <StatusBadge tone="info">{holdingLabels[event.holdingState]}</StatusBadge>
                      <StatusBadge tone="neutral">{formatLabels[event.format]}</StatusBadge>
                    </p>
                    <h3 className={styles.itemTitle}><Link href={`/events/${event.id}`}>{event.title}</Link></h3>
                    <p className={styles.meta}>
                      <time dateTime={htmlDateTime(event.startsAt)}>{formatEventDateTime(event.startsAt)}</time>（日本時間）
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </HomeSection>

          <HomeSection id="home-notifications" title="通知" moreHref="/notifications" moreLabel="通知をすべて見る"
            summary={<p className={styles.summary}>未読 <strong>{home.unreadNotificationCount}件</strong></p>}>
            {home.notifications.length === 0
              ? <EmptyState headingLevel={3} title="まだ通知はありません。" />
              : <NotificationList items={home.notifications} headingId="home-notifications" />}
          </HomeSection>

          {home.navigation.canEnterAdmin ? (
            <section className={styles.section} aria-labelledby="home-admin">
              <h2 id="home-admin" className={styles.sectionTitle}>管理</h2>
              <p className={styles.meta}>申請の審査・公開管理・利用者の管理を行えます。</p>
              <p className={styles.more}><Link href="/admin">管理エリアを開く</Link></p>
            </section>
          ) : null}
        </div>
      </div>
    </AppShell>
  );
}

function HomeSection({ id, title, moreHref, moreLabel, summary, children }: {
  id: string;
  title: string;
  moreHref: string;
  moreLabel: string;
  summary?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h2 id={id} className={styles.sectionTitle} tabIndex={-1}>{title}</h2>
      {summary}
      {children}
      <p className={styles.more}><Link href={moreHref}>{moreLabel}</Link></p>
    </section>
  );
}
