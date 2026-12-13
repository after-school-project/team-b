"use client";

import { useRef } from "react";
import { ChevronRightIcon } from "@/components/icons/Icons";
import { cx } from "@/components/ui/cx";
import type { NotificationListEntry } from "@/notifications/notifications";
import { htmlDateTime } from "./html-date-time";
import { canOpenTarget, formatDateTime, kindLabels, listedTargetNote, splitMessage } from "./notifications/labels";
import { useOpenNotificationTarget } from "./notifications/open-target";
import styles from "./page.module.css";

/**
 * ホーム（GE-01）の「最新の通知」（docs/DESIGN.md §9.2）。Q&A・お知らせと同じ行の一覧にし、行を押すと対象を開く。
 * 既読にする操作は通知一覧（GE-06）だけに置き、ホームでは開いただけで既読にしない。
 * 対象を開けない通知はリンクにせず、状態の案内を表示する。
 */
export function HomeNotifications({ items }: { items: NotificationListEntry[] }) {
  return (
    <ul className={styles.list}>
      {items.map((notification) => <HomeNotification key={notification.id} notification={notification} />)}
    </ul>
  );
}

function HomeNotification({ notification }: { notification: NotificationListEntry }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // 移動できなかった通知は、画面の再取得で行のリンクがなくなることがあるため、フォーカスをその通知の見出しへ移す（§9.10）。
  const { opening, error, open } = useOpenNotificationTarget(notification.id, {
    onFailure: () => headingRef.current?.focus(),
  });
  const unread = notification.readAt === null;
  const { summary, detail } = splitMessage(notification.message);
  const openable = canOpenTarget(notification.kind, notification.targetState);
  const note = listedTargetNote(notification.targetState, notification.screenPending);

  return (
    <li className={cx(styles.row, unread ? styles.notificationUnread : styles.notificationRead, !openable && styles.rowStatic)}>
      <p className={cx(styles.rowMeta, styles.notificationMeta)}>
        {unread ? <span className={styles.unreadMark}>未読</span> : null}
        <span>{kindLabels[notification.kind]}</span>
        <time className={styles.rowDate} dateTime={htmlDateTime(notification.createdAt)}>
          {formatDateTime(notification.createdAt)}
        </time>
      </p>
      <div className={styles.rowMain}>
        <h3 ref={headingRef} className={cx(styles.rowTitle, styles.notificationTitle)} tabIndex={-1}>
          {openable ? (
            // 遷移先は押したときにサーバーで確かめるため、href を持つリンクではなく、リンクの見た目のボタンにする。
            <button type="button" className={cx(styles.rowLink, styles.rowButton)} aria-disabled={opening || undefined}
              onClick={() => void open()}>
              {summary}
            </button>
          ) : summary}
        </h3>
        {detail ? <p className={styles.notificationDetail}>{detail}</p> : null}
        {note ? <p className={styles.notificationNote}>{note}</p> : null}
        <p className={styles.rowStatus} role="status">{opening ? "確認しています…" : null}</p>
        {error ? <p className={styles.rowError} role="alert">{error.message}</p> : null}
      </div>
      {openable ? <ChevronRightIcon className={styles.rowChevron} size={20} /> : null}
    </li>
  );
}
