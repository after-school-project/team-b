import type { ReactNode } from "react";
import { canWriteContent } from "@/auth/access";
import { listChannels } from "@/channels/reads";
import { AppShell } from "@/components/app-shell/AppShell";
import type { AppScreen } from "@/components/app-shell/screen";
import { cx } from "@/components/ui/cx";
import { readForScreen } from "@/db/screen-read";
import { ChannelList } from "./channel-list";
import styles from "./channels.module.css";

/** 一覧の区分ごとに最初に表示する件数。続きは画面の「さらに表示」で読み込む。 */
const firstPageLimit = 50;

/**
 * CH-01・CH-02 の共通の枠（docs/DESIGN.md §9.22）。幅960px以上は左に一覧、右にチャンネルを並べ、
 * 狭い画面は一覧とチャンネルを別の画面にする（表示の切り替えは CSS で行う）。
 */
export async function ChannelsScreen({ screen: { viewer, shell }, currentId, now, children }: {
  screen: AppScreen;
  /** 開いているチャンネル。CH-01 では省く。 */
  currentId?: string;
  /** 「6分前」などの基準の時刻。 */
  now: string;
  children: ReactNode;
}) {
  const [active, inactive] = await readForScreen((db) => Promise.all((["active", "inactive"] as const).map((activity) =>
    listChannels(db, viewer, { activity, limit: firstPageLimit, cursor: undefined }))));
  const page = ({ data, page: { nextCursor, totalCount } }: typeof active) => ({ items: data.items, nextCursor, totalCount });

  return (
    <AppShell viewer={shell} bleed>
      <div className={cx(styles.layout, currentId ? styles.hasChannel : styles.noChannel)}>
        <aside className={styles.list} aria-label="チャンネルの一覧">
          <ChannelList currentId={currentId} now={now} active={page(active)} inactive={page(inactive)}
            canCreate={canWriteContent(viewer)} canBeAnonymous={!viewer.roles.schoolManager} />
        </aside>
        <div className={styles.main}>{children}</div>
      </div>
    </AppShell>
  );
}
