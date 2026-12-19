"use client";

import Link from "next/link";
import { useState } from "react";
import { htmlDateTime } from "@/app/html-date-time";
import { ChevronRightIcon, HashIcon, PlusIcon } from "@/components/icons/Icons";
import { Button } from "@/components/ui";
import { get } from "./channel-client";
import { CreateDialog } from "./create-dialog";
import { useFlash } from "./flash";
import { activityLabel, fullLabel } from "./format";
import styles from "./channels.module.css";

type Item = { id: string; name: string; builtin: boolean; lastActivityAt: string };
type Page = { items: Item[]; nextCursor: string | null; totalCount: number };

export const profileHiddenNotice = "プロフィールが非表示のため、チャンネルの作成と書き込みはできません。";

/** 操作の結果の案内。いつも置いておき、文字が入ったときに読み上げる。 */
export function StatusNote({ text }: { text: string }) {
  return <p className={text ? styles.statusNote : styles.statusEmpty} role="status">{text}</p>;
}

/** 一覧の1つの区分（通常・しばらく書き込みなし）。 */
function Rows({ activity, page, currentId, now }: {
  activity: "active" | "inactive"; page: Page; currentId?: string; now: string;
}) {
  // 続きは、もとの取得結果とあわせて持つ。画面を取得し直したら、並びが変わるため最初のページからやり直す。
  const [more, setMore] = useState({ page, items: [] as Item[], nextCursor: page.nextCursor });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const { items, nextCursor } = more.page === page ? more : { items: [], nextCursor: page.nextCursor };
  const shown = new Set(page.items.map(({ id }) => id));

  async function loadMore() {
    if (!nextCursor || loading) return;
    setLoading(true);
    setError(false);
    const query = new URLSearchParams({ activity, limit: "50", cursor: nextCursor });
    const result = await get<{ items: Item[] }>(`/api/v1/channels?${query}`);
    if (result) setMore({ page, items: [...items, ...result.data.items], nextCursor: result.nextCursor });
    else setError(true);
    setLoading(false);
  }

  return (
    <>
      <ul className={styles.rows}>
        {[...page.items, ...items.filter(({ id }) => !shown.has(id))].map((channel) => (
          <li key={channel.id}>
            <Link className={styles.row} href={`/channels/${channel.id}`} prefetch={false}
              aria-current={channel.id === currentId ? "page" : undefined}>
              <HashIcon size={18} className={styles.rowHash} />
              <span className={styles.rowName}>{channel.name}</span>
              <time className={styles.rowTime} dateTime={htmlDateTime(channel.lastActivityAt)} title={fullLabel(channel.lastActivityAt)}>
                {activityLabel(channel.lastActivityAt, now)}
              </time>
            </Link>
          </li>
        ))}
      </ul>
      {error ? <p className={styles.loadError} role="alert">読み込めませんでした。もう一度お試しください。</p> : null}
      {nextCursor ? (
        <p className={styles.more}>
          <Button type="button" variant="secondary" compact aria-disabled={loading || undefined} onClick={loadMore}>
            {loading ? "読み込み中…" : "さらに表示"}
          </Button>
        </p>
      ) : null}
    </>
  );
}

/**
 * チャンネルの一覧（CH-01。docs/DESIGN.md §9.22）。最後の書き込みの新しい順に並べ、30日を過ぎたものは下の折りたたみに分ける。
 * 開いているチャンネルは、案内の背景と枠線、`aria-current` で示す。
 */
export function ChannelList({ currentId, now, active, inactive, canCreate, canBeAnonymous }: {
  currentId?: string;
  now: string;
  active: Page;
  inactive: Page;
  /** チャンネルを作成できるか（プロフィール公開中）。 */
  canCreate: boolean;
  /** 匿名を選べるか。学校管理者は選べない。 */
  canBeAnonymous: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const { text: status } = useFlash(currentId ? null : "channels-title");
  const Heading = currentId ? "h2" : "h1";
  return (
    <div className={styles.listInner}>
      <div className={styles.listHead}>
        <Heading id="channels-title" tabIndex={-1} className={styles.listTitle}>チャンネル</Heading>
        {canCreate ? (
          <Button type="button" variant="secondary" compact pill aria-haspopup="dialog" aria-label="チャンネルを作成"
            onClick={() => setCreating(true)}>
            <PlusIcon size={18} />作成
          </Button>
        ) : null}
      </div>
      {canCreate ? null : <p className={styles.unavailable}>{profileHiddenNotice}</p>}
      {currentId ? null : <StatusNote text={status} />}
      <nav aria-label="チャンネル一覧">
        <Rows activity="active" page={active} currentId={currentId} now={now} />
        {inactive.totalCount > 0 ? (
          <details className={styles.inactive} open={inactive.items.some(({ id }) => id === currentId) || undefined}>
            <summary className={styles.inactiveSummary}>
              <ChevronRightIcon size={18} className={styles.inactiveChevron} />
              しばらく書き込みなし<span className={styles.count}>{inactive.totalCount}</span>
            </summary>
            <p className={styles.inactiveLead}>最後の書き込みから30日以上たったチャンネルです。書き込むと上の一覧に戻ります。</p>
            <Rows activity="inactive" page={inactive} currentId={currentId} now={now} />
          </details>
        ) : null}
      </nav>
      {canCreate ? <CreateDialog open={creating} onClose={() => setCreating(false)} canBeAnonymous={canBeAnonymous} /> : null}
    </div>
  );
}
