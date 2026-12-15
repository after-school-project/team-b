"use client";

import { useRef, type ReactNode } from "react";
import { htmlDateTime } from "@/app/html-date-time";
import { ChevronRightIcon } from "@/components/icons/Icons";
import { cx } from "@/components/ui/cx";
import type { NotificationListEntry } from "@/notifications/notifications";
import { canOpenTarget, formatDateTime, kindLabels, listedTargetNote, splitMessage } from "./labels";
import styles from "./notification-row.module.css";
import { useOpenNotificationTarget } from "./open-target";

/** 通知の文面（行の見出し）の ID。行の中の操作の説明に使う。 */
export function notificationTitleId(notificationId: string) {
  return `notification-${notificationId}`;
}

/** 通知の行の一覧。ホームの「最新の通知」（GE-01）と通知一覧（GE-06）で共有する。 */
export function NotificationRows({ children }: { children: ReactNode }) {
  return <ul className={styles.list}>{children}</ul>;
}

type NotificationRowProps = {
  notification: NotificationListEntry;
  read: boolean;
  /**
   * 通知一覧（GE-06）の行。本人向けの理由を省略せずに表示し、対象を開けなかったときの案内をエラーの面にして、
   * フォーカスを移した見出しに枠を出す。指定しないとホームの行（理由は1行に省略）。
   */
  full?: boolean;
  /** 行の右（狭い画面では下）に置く操作。行全体のリンクより手前に置く。 */
  action?: ReactNode;
  /** 行の操作の結果の案内。行全体のリンクより手前に置く。 */
  message?: ReactNode;
  /** 対象を開く操作を始めるとき（前の案内を消すなど）。 */
  onOpenStart?: () => void;
};

/**
 * 通知の行（docs/DESIGN.md §9.2・§9.10）。未読（点と文字）・種別・日時、通知の文、本人向けの理由を置き、行を押すと対象を開く。
 * 開いただけでは既読にしない。対象を開けない通知はリンクにせず、状態の案内を表示する。
 */
export function NotificationRow({ notification, read, full = false, action, message, onOpenStart }: NotificationRowProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // 移動できなかった通知は、画面の再取得で行のリンクがなくなることがあるため、フォーカスをその通知の見出しへ移す（§9.10）。
  const { opening, error, open } = useOpenNotificationTarget(notification.id, {
    onStart: onOpenStart,
    onFailure: () => headingRef.current?.focus(),
  });
  const { summary, detail } = splitMessage(notification.message);
  const openable = canOpenTarget(notification.kind, notification.targetState);
  // 資格を失った通知などは、再取得で文面も状態案内に置き換わる。開けなかったときの案内と同じなら、見出しをエラーの表示にして重ねない。
  // 案内は置き換わる前に role="alert" で読み上げる。見出しの中に alert を置くと見出しの名前が空になるため、ここでは付けない。
  const errorInTitle = error !== null && error.message === summary;
  const note = listedTargetNote(notification.targetState, notification.screenPending);

  return (
    <li className={cx(styles.row, full && styles.full, read && styles.read, !openable && styles.static)}>
      <p className={styles.meta}>
        {read ? null : <span className={styles.unreadMark}>未読</span>}
        <span>{kindLabels[notification.kind]}</span>
        <time className={styles.date} dateTime={htmlDateTime(notification.createdAt)}>
          {formatDateTime(notification.createdAt)}
        </time>
      </p>
      <div className={styles.main}>
        <h3 ref={headingRef} id={notificationTitleId(notification.id)} className={styles.title} tabIndex={-1}>
          {openable ? (
            // 遷移先は押したときにサーバーで確かめるため、href を持つリンクではなく、リンクの見た目のボタンにする。
            <button type="button" className={styles.link} aria-disabled={opening || undefined} onClick={() => void open()}>
              {summary}
            </button>
          ) : errorInTitle ? <span className={styles.error}>{summary}</span> : summary}
        </h3>
        {detail ? <p className={styles.detail}>{detail}</p> : null}
        {/* 開けなかったときの案内と同じ文言は、重ねて表示しない。 */}
        {note && note !== error?.message ? <p className={styles.note}>{note}</p> : null}
        <p className={styles.status} role="status">{opening ? "確認しています…" : null}</p>
        {error && !errorInTitle ? <p className={styles.error} role="alert">{error.message}</p> : null}
        {message ? <div className={styles.message}>{message}</div> : null}
      </div>
      {action ? <div className={styles.action}>{action}</div> : null}
      {openable ? <ChevronRightIcon className={styles.chevron} size={20} /> : null}
    </li>
  );
}
