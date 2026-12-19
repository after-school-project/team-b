import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import type { Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { listComments, loadChannel } from "@/channels/reads";
import type { ChannelView as ChannelData } from "@/channels/views";
import { requireAppScreen } from "@/components/app-shell/screen";
import { StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { ChannelsScreen } from "../channels-screen";
import { BackLink, ChannelView } from "../channel-view";
import type { CommentPage } from "../thread";
import styles from "../channels.module.css";

export const metadata: Metadata = { title: "チャンネル" };

/** 1ページの書き込みの件数。さらに古い書き込みは、画面の「以前の書き込みを表示」で読み込む。 */
const pageLimit = 50;

const notFoundAsNull = (error: unknown) => {
  if (error instanceof ApiError && error.code === "NOT_FOUND") return null;
  throw error;
};

type Loaded = {
  channel: ChannelData;
  /** 書き込み。中身を表示できないチャンネルでは null。 */
  comments: CommentPage | null;
  /** 最新のページではなく、`?comment=` の書き込みを含む過去のページを表示しているか。 */
  past: boolean;
};

async function loadScreen(viewer: Viewer, channelId: string, commentId: string | undefined): Promise<Loaded | null> {
  const read = () => readForScreen((db) => loadChannel(db, viewer, channelId)).catch(notFoundAsNull);
  const readComments = (anchorCommentId?: string) => readForScreen((db) =>
    listComments(db, viewer, channelId, { limit: pageLimit, cursor: undefined, anchorCommentId })).catch(notFoundAsNull);

  const channel = await read();
  if (!channel) return null;
  if (channel.name === null) return { channel, comments: null, past: false };
  const latest = await readComments();
  if (!latest) {
    // チャンネルを読んだ後に、非表示・削除になった。状態の案内を出すため読み直す。
    const current = await read();
    return current && { channel: current, comments: null, past: false };
  }
  const toPage = ({ data, page }: typeof latest): CommentPage => ({ items: data.items, nextCursor: page.nextCursor });
  if (commentId && !latest.data.items.some(({ id }) => id === commentId)) {
    const anchored = await readComments(commentId);
    if (anchored) return { channel, comments: toPage(anchored), past: true };
  }
  return { channel, comments: toPage(latest), past: false };
}

/**
 * CH-02 チャンネル（docs/DESIGN.md §9.22）。中身を表示できない非表示・削除済みのチャンネルは、状態の案内だけを出す。
 * `?comment=` は、通報案件・通知から開いたときに示す書き込み。チャンネルにない書き込みの指定は無視する。
 */
export default async function ChannelPage({ params, searchParams }: {
  params: Promise<{ channelId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { channelId } = await params;
  const query = await searchParams;
  const screen = await requireAppScreen(`/channels/${encodeURIComponent(channelId)}`, query);
  const id = uuid.safeParse(channelId);
  if (!id.success) notFound();
  const commentId = uuid.safeParse(query.comment).data;
  const loaded = await loadScreen(screen.viewer, id.data, commentId);
  if (!loaded) notFound();
  const { channel, comments, past } = loaded;
  const now = new Date().toISOString();

  return (
    <ChannelsScreen screen={screen} currentId={channel.id} now={now}>
      {channel.name === null || comments === null ? (
        <WithheldChannel deleted={channel.publicationState === "deleted"} />
      ) : (
        <ChannelView key={`${channel.id}:${commentId ?? ""}`} channel={{ ...channel, name: channel.name }} comments={comments}
          past={past} targetId={commentId} now={now} canBeAnonymous={!screen.viewer.roles.schoolManager} />
      )}
    </ChannelsScreen>
  );
}

/** 中身を表示できないチャンネルの状態の案内。名前・説明・書き込みは出さない。 */
function WithheldChannel({ deleted }: { deleted: boolean }) {
  return (
    <section className={styles.channel} aria-labelledby="channel-title">
      <BackLink />
      <h1 id="channel-title" className={styles.withheldTitle} tabIndex={-1}>チャンネル</h1>
      <div className={styles.withheldChannel}>
        <StatusBadge tone="neutral">{deleted ? "削除済み" : "非表示"}</StatusBadge>
        <p>{deleted ? "このチャンネルは削除されました。" : "このチャンネルは現在表示できません。"}</p>
        <Link href="/channels">チャンネル一覧へ</Link>
      </div>
    </section>
  );
}
