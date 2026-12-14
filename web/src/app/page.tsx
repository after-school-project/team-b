import Link from "next/link";
import type { ReactNode } from "react";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { EmptyState } from "@/components/feedback/StateMessage";
import { ArrowRightIcon, ChevronRightIcon } from "@/components/icons/Icons";
import { buttonClassName, StatusBadge } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { readForScreen } from "@/db/screen-read";
import { readHomeEntries } from "@/home/home";
import { formatLabels, holdingLabels } from "./events/labels";
import { formatDotDate, formatEventFullDateTime, formatEventStamp, formatTime } from "./home-format";
import { HomeHero } from "./home-hero";
import { heroLightingAt } from "./home-hero-lighting";
import { HomeNotifications } from "./home-notifications";
import { htmlDateTime } from "./html-date-time";
import { formatDateTime, resolutionLabels } from "./questions/labels";
import styles from "./page.module.css";

const noticeOriginLabels = { school: "学校公式", alumni: "卒業生" } as const;

/**
 * 画面に出す開催予定のイベントの件数（docs/DESIGN.md §9.2）。広い画面の2列のカードを2段でそろえる。
 * 取得（`readHomeEntries`・API-COM-02）は既存設計のとおり5件のままにし、画面でだけ先頭の4件を表示する（2026-12-14 承認者の決定。Issue #136 のコメントと AC-08）。
 */
const HOME_EVENT_DISPLAY_LIMIT = 4;

/**
 * GE-01 ホーム（docs/DESIGN.md §9.2）。校舎の写真のヒーローと、最新Q&A・新着お知らせ・直近通知を各5件、
 * 開催予定イベントを4件と、通知の未読件数を表示する。各領域は対応する一覧と同じ条件で取得し（`readHomeEntries`）、一覧へ「すべて見る」、
 * 各項目から詳細へ移動できる。管理エリアへの導線は、有効な管理権限があるときだけ表示する。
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
    <AppShell viewer={headerViewer} hero>
      <HomeHero initialLighting={heroLightingAt(referenceTime)} contentId="home-questions-section"
        contentHeadingId="home-questions" />

      <HomeSection id="home-questions" label="Q&A" title="最新のQ&A" moreHref="/questions" moreTarget="Q&Aを">
        {home.questions.length === 0 ? <EmptyState headingLevel={3} title="まだ質問はありません。" /> : (
          <ul className={styles.list}>
            {home.questions.map((question) => (
              <li key={question.id} className={styles.row}>
                <p className={styles.rowMeta}>{question.category.name}</p>
                <div className={styles.rowMain}>
                  <h3 className={styles.rowTitle}>
                    <Link className={styles.rowLink} href={`/questions/${question.id}`}>{question.title}</Link>
                  </h3>
                  <p className={styles.rowSub}>
                    <StatusBadge tone={question.resolution === "resolved" ? "success" : "warning"}>
                      {resolutionLabels[question.resolution]}
                    </StatusBadge>
                    <span>
                      {question.author.displayName}・
                      <time dateTime={htmlDateTime(question.createdAt)}>{formatDateTime(question.createdAt)}</time>
                    </span>
                  </p>
                </div>
                <ChevronRightIcon className={styles.rowChevron} size={20} />
              </li>
            ))}
          </ul>
        )}
      </HomeSection>

      <HomeSection id="home-notices" label="NEWS" title="新着のお知らせ" moreHref="/notices" moreTarget="お知らせを" band>
        {home.notices.length === 0 ? <EmptyState headingLevel={3} title="公開中のお知らせはありません。" /> : (
          <ul className={styles.list}>
            {home.notices.map((notice) => (
              <li key={notice.id} className={styles.row}>
                <p className={styles.rowMeta}>
                  <time className={styles.rowDate} dateTime={htmlDateTime(notice.firstPublishedAt)}>
                    {formatDotDate(notice.firstPublishedAt)}
                  </time>
                </p>
                <div className={styles.rowMain}>
                  <h3 className={styles.rowTitle}>
                    <Link className={styles.rowLink} href={`/notices/${notice.id}`}>{notice.title}</Link>
                  </h3>
                  <p className={styles.rowSub}>
                    <StatusBadge tone="info">{noticeOriginLabels[notice.originKind]}</StatusBadge>
                    <span>{notice.author.displayName}・{formatTime(notice.firstPublishedAt)}</span>
                  </p>
                </div>
                <ChevronRightIcon className={styles.rowChevron} size={20} />
              </li>
            ))}
          </ul>
        )}
      </HomeSection>

      <HomeSection id="home-events" label="EVENTS" title="開催予定のイベント" moreHref="/events" moreTarget="イベントを">
        {home.events.length === 0 ? <EmptyState headingLevel={3} title="開催予定のイベントはありません。" /> : (
          <ul className={styles.eventGrid}>
            {home.events.slice(0, HOME_EVENT_DISPLAY_LIMIT).map((event) => {
              const stamp = formatEventStamp(event.startsAt);
              return (
                <li key={event.id}>
                  <article className={styles.eventCard}>
                    <p className={styles.eventStamp} aria-hidden="true">
                      <span className={styles.eventDate}>{stamp.date}</span>
                      <span className={styles.eventWeekday}>{stamp.weekday}</span>
                    </p>
                    <h3 className={styles.eventTitle}>
                      <Link className={styles.rowLink} href={`/events/${event.id}`}>{event.title}</Link>
                    </h3>
                    <p className={styles.eventWhen}>
                      <time dateTime={htmlDateTime(event.startsAt)}>{formatEventFullDateTime(event.startsAt)}</time>（日本時間）
                    </p>
                    <p className={styles.badges}>
                      <StatusBadge tone="info">{holdingLabels[event.holdingState]}</StatusBadge>
                      <StatusBadge tone="neutral">{formatLabels[event.format]}</StatusBadge>
                    </p>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </HomeSection>

      <HomeSection id="home-notifications" label="FOR YOU" title="最新の通知" moreHref="/notifications" moreTarget="通知を"
        band summary={<p className={styles.summary}>未読 <strong>{home.unreadNotificationCount}</strong>件</p>}>
        {home.notifications.length === 0
          ? <EmptyState headingLevel={3} title="まだ通知はありません。" />
          : <HomeNotifications items={home.notifications} />}
      </HomeSection>

      {home.navigation.canEnterAdmin ? (
        <section className={styles.admin} aria-labelledby="home-admin">
          <div className={styles.adminInner}>
            <div>
              <h2 id="home-admin" className={styles.adminTitle}>管理</h2>
              <p className={styles.adminText}>申請の審査・公開管理・利用者の管理を行えます。</p>
            </div>
            <Link className={buttonClassName({ variant: "secondary" })} href="/admin">管理エリアを開く</Link>
          </div>
        </section>
      ) : null}
    </AppShell>
  );
}

/**
 * ホームの領域。英字の見出し（装飾。読み上げない）・その下の線・日本語の見出し・「すべて見る」を左に、一覧を右に置く。
 * 狭い画面では縦に並べる（§9.2）。
 */
function HomeSection({ id, label, title, moreHref, moreTarget, summary, band = false, children }: {
  id: string;
  label: string;
  title: string;
  moreHref: string;
  /** 「すべて見る」の前に読み上げる対象（例：Q&Aを）。 */
  moreTarget: string;
  summary?: ReactNode;
  /** 補助背景の帯にする（お知らせ・通知）。 */
  band?: boolean;
  children: ReactNode;
}) {
  return (
    <section id={`${id}-section`} className={cx(styles.section, band && styles.sectionBand)} aria-labelledby={id}>
      <div className={styles.sectionInner}>
        <div className={styles.sectionHead}>
          <p className={styles.display} aria-hidden="true">{label}</p>
          <h2 id={id} className={styles.sectionTitle} tabIndex={-1}>{title}</h2>
          {summary}
          {/* 読み上げの名前は対象を前に付けて1語にする（例：「Q&Aをすべて見る」）。見える文字「すべて見る」を名前に含める。 */}
          <Link className={styles.more} href={moreHref} aria-label={`${moreTarget}すべて見る`}>
            <span>すべて見る</span>
            <ArrowRightIcon size={16} />
          </Link>
        </div>
        <div className={styles.sectionBody}>{children}</div>
      </div>
    </section>
  );
}
