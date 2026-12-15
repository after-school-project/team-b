import type { EventContent } from "@/events/event-detail";
import type { HoldingState } from "@/events/holding-state";
import { formatEventDateTime, formatLabels, htmlDateTime } from "./labels";
import styles from "./event-content.module.css";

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

/**
 * EventContent の日時・形式・場所・外部リンク・内容。公開詳細（EV-02）と本人向け（EV-04・EV-05）で共用する。
 * 終了・中止の公開本体では、外部リンクに注意を添える。`idPrefix` は同じ画面に複数置く場合の ID の重複を避ける。
 */
export function EventContentDetails({ content, holdingState, idPrefix = "event" }: {
  content: EventContent;
  holdingState: HoldingState | null;
  idPrefix?: string;
}) {
  const externalUrl = safeExternalUrl(content.externalUrl);
  const finished = holdingState === "ended" || holdingState === "cancelled";
  const warningId = `${idPrefix}-external-warning`;
  return (
    <>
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
                <p id={warningId} className={styles.warning}>
                  {holdingState === "cancelled" ? "開催中止" : "開催終了"}
                  のイベントです。リンク先の情報が古い、または受付を終了している可能性があります。
                </p>
              )}
              {externalUrl ? (
                <>
                  <a href={externalUrl} target="_blank" rel="noopener noreferrer"
                    aria-describedby={finished ? warningId : undefined}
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

      <section aria-labelledby={`${idPrefix}-description`} className={styles.section}>
        <h2 id={`${idPrefix}-description`} className={styles.subheading}>内容</h2>
        <p className={styles.preWrap}>{content.description}</p>
      </section>
    </>
  );
}
