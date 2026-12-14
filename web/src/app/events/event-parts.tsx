import Link from "next/link";
import { formatEventStamp, formatTime } from "@/app/home-format";
import { htmlDateTime } from "@/app/html-date-time";
import listStyles from "@/app/notices/notices.module.css";
import { CalendarIcon, ClockIcon, ExternalLinkIcon, MonitorIcon, PinIcon } from "@/components/icons/Icons";
import { StatusBadge, VisuallyHidden } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import type { EventContent } from "@/events/event-detail";
import type { HoldingState } from "@/events/holding-state";
import { formatLabels, holdingLabels, holdingTones } from "./labels";
import styles from "./events.module.css";

/*
 * イベントの画面で共通に使う部品（docs/DESIGN.md §9.12）。EV-01・EV-04 の一覧の行、EV-02・EV-04・EV-05 の開催情報。
 * 表示する項目と文言は、置き換える前の EventContentDetails と同じ。日時はどれも日本時間で示す。
 */

const timeZone = "Asia/Tokyo";
const dayFormat = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short", timeZone });
const shortDayFormat = new Intl.DateTimeFormat("ja-JP", { month: "long", day: "numeric", weekday: "short", timeZone });
const yearFormat = new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone });
const dateKey = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", timeZone });

/** 2026年12月18日(金) */
export function formatEventDay(value: string) {
  return dayFormat.format(new Date(value));
}

const sameDay = (a: string, b: string) => dateKey.format(new Date(a)) === dateKey.format(new Date(b));

/** 終了の表示。開始と同じ日なら「20:30」、別の日なら「12月19日(土) 10:00」。 */
export function formatEventEnd({ startsAt, endsAt }: { startsAt: string; endsAt: string }) {
  if (sameDay(startsAt, endsAt)) return formatTime(endsAt);
  return `${shortDayFormat.format(new Date(endsAt))} ${formatTime(endsAt)}`;
}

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

/** 公開のイベント（EV-01）と自分のイベント（EV-04）の切り替え（下線のタブ）。 */
export function EventSectionNav({ current }: { current: "public" | "mine" }) {
  return (
    <div className={listStyles.toolbar}>
      <nav className={listStyles.sectionNav} aria-label="イベントのメニュー">
        <Link href="/events" aria-current={current === "public" ? "page" : undefined}>公開のイベント</Link>
        <Link href="/me/events" aria-current={current === "mine" ? "page" : undefined}>自分のイベント</Link>
      </nav>
    </div>
  );
}

/**
 * 行の左・詳細の見出しの横に置く開催日（装飾）。ホームのイベントカードの日付（12.18 FRI）と同じ表し方に、年を添える。
 * 読み上げは行・詳細の中の <time> で伝えるため、ここは読み上げない。終了・中止は色を落とす。
 */
export function EventStamp({ startsAt, holdingState }: { startsAt: string; holdingState: HoldingState | null }) {
  const stamp = formatEventStamp(startsAt);
  return (
    <p className={cx(styles.stamp, holdingState && holdingState !== "scheduled" && styles.stampPast)} aria-hidden="true">
      <span className={styles.stampYear}>{yearFormat.format(new Date(startsAt))}</span>
      <span className={styles.stampDate}>{stamp.date}</span>
      <span className={styles.stampWeekday}>{stamp.weekday}</span>
    </p>
  );
}

/**
 * 一覧の行の開始日時。日付は左の開催日で示すため、見える文字は時刻だけにし、読み上げには日付も含める。
 * 一覧の API（API-EV-01・API-EV-06）は終了日時・開催場所を返さないため、行には開始の時刻だけを示す。
 */
export function EventRowWhen({ startsAt }: { startsAt: string }) {
  return (
    <span className={styles.metaItem}>
      <ClockIcon size={16} />
      <time dateTime={htmlDateTime(startsAt)}>
        <VisuallyHidden>{formatEventDay(startsAt)} </VisuallyHidden>
        {formatTime(startsAt)}開始
      </time>
    </span>
  );
}

export function HoldingBadge({ state }: { state: HoldingState }) {
  return <StatusBadge tone={holdingTones[state]}>{holdingLabels[state]}</StatusBadge>;
}

/**
 * 開催情報（日時・開催形式・開催場所・参加方法・外部リンク）。公開詳細（EV-02）と本人向け（EV-04・EV-05）で共用する。
 * 終了・中止のイベントでは、外部リンクに注意を添える。`idPrefix` は同じ画面に複数置く場合の ID の重複を避ける。
 */
export function EventFacts({ content, holdingState, idPrefix = "event" }: {
  content: EventContent;
  holdingState: HoldingState | null;
  idPrefix?: string;
}) {
  const externalUrl = safeExternalUrl(content.externalUrl);
  const finished = holdingState === "ended" || holdingState === "cancelled";
  const warningId = `${idPrefix}-external-warning`;
  return (
    <dl className={styles.facts}>
      <div className={styles.fact}>
        <dt className={styles.factLabel}><CalendarIcon size={18} />日時</dt>
        <dd className={styles.factValue}>
          <time className={styles.factStrong} dateTime={htmlDateTime(content.startsAt)}>{formatEventDay(content.startsAt)}</time>
          <span>
            {formatTime(content.startsAt)}〜
            {content.endsAt ? (
              <time dateTime={htmlDateTime(content.endsAt)}>
                {formatEventEnd({ startsAt: content.startsAt, endsAt: content.endsAt })}
              </time>
            ) : null}
            <span className={styles.factSub}>（日本時間）</span>
          </span>
          {content.endsAt ? null : <span className={styles.factSub}>終了時刻の指定なし（開始日の終わりまで）</span>}
        </dd>
      </div>
      <div className={styles.fact}>
        <dt className={styles.factLabel}>
          {content.format === "online" ? <MonitorIcon size={18} /> : <PinIcon size={18} />}
          開催形式
        </dt>
        <dd className={styles.factValue}><span className={styles.factStrong}>{formatLabels[content.format]}</span></dd>
      </div>
      {content.venue !== null ? (
        <div className={styles.fact}>
          <dt className={styles.factLabel}>開催場所</dt>
          <dd className={cx(styles.factValue, styles.preWrap)}>{content.venue}</dd>
        </div>
      ) : null}
      {content.participationInfo !== null ? (
        <div className={styles.fact}>
          <dt className={styles.factLabel}>参加方法</dt>
          <dd className={cx(styles.factValue, styles.preWrap)}>{content.participationInfo}</dd>
        </div>
      ) : null}
      {content.externalUrl !== null ? (
        <div className={styles.fact}>
          <dt className={styles.factLabel}>外部リンク</dt>
          <dd className={styles.factValue}>
            {finished ? (
              <span id={warningId} className={styles.externalWarning}>
                {holdingState === "cancelled" ? "開催中止" : "開催終了"}
                のイベントです。リンク先の情報が古い、または受付を終了している可能性があります。
              </span>
            ) : null}
            {externalUrl ? (
              <>
                <a className={styles.externalLink} href={externalUrl} target="_blank" rel="noopener noreferrer"
                  aria-describedby={finished ? warningId : undefined}>
                  {externalUrl}
                  <ExternalLinkIcon size={16} />
                </a>
                <span className={styles.factSub}>外部サイトが新しいタブで開きます。</span>
              </>
            ) : <span>{content.externalUrl}</span>}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}
