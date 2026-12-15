"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PageInfo } from "@/api/response";
import { outcomeMessage } from "@/app/admin/submit-outcome";
import { useSubmission } from "@/app/admin/use-submission";
import listStyles from "@/app/me/questions/page.module.css";
import { ResultsPager } from "@/app/results-focus";
import { Button } from "@/components/ui";
import type { NotificationListEntry } from "@/notifications/notifications";
import { notificationResultsId, type NotificationState } from "./notification-filters";
import { NotificationRow, NotificationRows, notificationTitleId } from "./notification-row";
import styles from "./page.module.css";

const readStates = ["read"] as const;

type NotificationResultsProps = {
  items: NotificationListEntry[];
  page: PageInfo;
  state: NotificationState;
  /** 今のページ（1から）。ページ送りを入れる前の URL（`cursor` だけ）では分からないため null。 */
  pageNumber: number | null;
  /** 絞り込みを保ったまま最初のページ・前後のページを表示するURL。端のページでは null。 */
  firstPageHref: string;
  prevPageHref: string | null;
  nextPageHref: string | null;
};

/**
 * 通知一覧の結果（GE-06。docs/DESIGN.md §8.3・§9.10）。件数・行の一覧・ページ送り。未読の通知には「既読にする」を表示する。
 * 既読にした後は、ボタンがなくなるためフォーカスを結果の見出しへ移し、画面を再取得してヘッダーの未読件数も更新する。
 * 成功の案内は、「未読のみ」で最後の通知を既読にして一覧が空になっても残す。
 * 続きのページが空になったとき（既読にして未読が減ったときなど）は、「ありません」と表示せず、ページ送りの代わりに
 * 案内と「最初のページを表示」を出す（`Pager`）。
 */
export function NotificationResults({
  items, page, state, pageNumber, firstPageHref, prevPageHref, nextPageHref,
}: NotificationResultsProps) {
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  // 再取得が終わるまでの間も、既読にした通知を既読として表示する。
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(() => new Set());
  const emptyAfterFirst = items.length === 0 && pageNumber !== 1 && page.totalCount > 0;

  function handleRead(id: string) {
    setReadIds((current) => new Set(current).add(id));
    setStatus("通知を既読にしました。");
    document.getElementById(notificationResultsId)?.focus();
    router.refresh();
  }

  return (
    <section className={listStyles.results} aria-labelledby={notificationResultsId}>
      <h2 id={notificationResultsId} className={listStyles.resultsTitle} tabIndex={-1}>
        {state === "unread" ? "未読の通知" : "通知"} <span className={listStyles.count}>{page.totalCount}</span>件
      </h2>
      <div role="status">{status ? <p className={styles.status}>{status}</p> : null}</div>
      {items.length > 0 ? (
        <NotificationRows>
          {items.map((notification) => (
            <NotificationItem
              key={notification.id}
              notification={notification}
              read={notification.readAt !== null || readIds.has(notification.id)}
              onRead={() => handleRead(notification.id)}
              onStart={() => setStatus(null)}
            />
          ))}
        </NotificationRows>
      ) : emptyAfterFirst ? null : (
        <div className={listStyles.empty}>
          <h3 className={listStyles.emptyTitle}>
            {state === "unread" ? "未読の通知はありません。" : "まだ通知はありません。"}
          </h3>
        </div>
      )}
      <ResultsPager
        label="通知一覧のページ"
        page={pageNumber}
        pageSize={page.limit}
        totalCount={page.totalCount}
        itemCount={items.length}
        prevHref={prevPageHref}
        nextHref={nextPageHref}
        firstHref={firstPageHref}
        changedMessage={emptyAfterFirst
          ? "一覧が変わったため、この続きに表示できる通知はありません。最初のページから確認してください。"
          : undefined}
      />
    </section>
  );
}

/** 通知の行と、未読の通知の「既読にする」（API-NT-03）。 */
function NotificationItem({ notification, read, onRead, onStart }: {
  notification: NotificationListEntry;
  read: boolean;
  onRead: () => void;
  onStart: () => void;
}) {
  const router = useRouter();
  const { sending, submit } = useSubmission(`/api/v1/notifications/${encodeURIComponent(notification.id)}/read`, readStates);
  const [error, setError] = useState<{ message: string; reload: boolean } | null>(null);

  async function markRead() {
    // 送信中もフォーカスを保つため disabled にせず、ここで二重の操作を受け付けない。
    if (sending) return;
    setError(null);
    onStart();
    const outcome = await submit({});
    if (outcome === null) return;
    if (outcome.kind === "done") {
      onRead();
      return;
    }
    setError(outcomeMessage(outcome.kind, "既読にする操作"));
  }

  return (
    <NotificationRow
      full
      notification={notification}
      read={read}
      onOpenStart={onStart}
      action={read ? null : (
        <Button type="button" variant="quiet" compact aria-disabled={sending || undefined}
          aria-describedby={notificationTitleId(notification.id)} onClick={() => void markRead()}>
          {sending ? "既読にしています…" : "既読にする"}
        </Button>
      )}
      message={!read && error ? (
        <div className={styles.readError} role="alert">
          <p>{error.message}</p>
          {error.reload ? (
            <Button type="button" variant="text" onClick={() => router.refresh()}>再読み込みする</Button>
          ) : null}
        </div>
      ) : null}
    />
  );
}
