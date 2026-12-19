"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { DeleteDialog } from "@/app/questions/[questionId]/delete-confirm";
import { VisibilityDialog } from "@/app/questions/[questionId]/visibility-action";
import type { ChannelCommentView, ChannelView as ChannelData } from "@/channels/views";
import { ArrowLeftIcon, HashIcon, InfoIcon } from "@/components/icons/Icons";
import { ReportDialog } from "@/components/report/ReportDialog";
import { Button, MenuButton, MoreMenu, StatusBadge, VisuallyHidden } from "@/components/ui";
import { get } from "./channel-client";
import { profileHiddenNotice, StatusNote } from "./channel-list";
import { commentElementId, CommentItem, WriterName, type OpenDialog } from "./comment-item";
import { Composer } from "./composer";
import { setFlash, useFlash } from "./flash";
import { continuesGroup, dayHeading, dayKey, fullLabel } from "./format";
import { RevealWriterDialog } from "./reveal-writer-dialog";
import { mergeComments, refreshThread, threadOf, type CommentPage } from "./thread";
import styles from "./channels.module.css";

const pageLimit = 50;

/** 狭い画面だけに出す、一覧へ戻るリンク。 */
export function BackLink() {
  return (
    <p className={styles.backBar}>
      <Link className={styles.back} href="/channels"><ArrowLeftIcon size={20} />チャンネル一覧へ</Link>
    </p>
  );
}

/** 日付ごとに分ける。 */
function groupByDay(comments: ChannelCommentView[]) {
  const days: { key: string; comments: ChannelCommentView[] }[] = [];
  for (const comment of comments) {
    const key = dayKey(comment.createdAt);
    const last = days.at(-1);
    if (last?.key === key) last.comments.push(comment);
    else days.push({ key, comments: [comment] });
  }
  return days;
}

/** 次に書き込みの一覧を描き直した後の、移動・フォーカスの先。 */
type NextMove = { type: "end" } | { type: "comment"; id: string; block: ScrollLogicalPosition };

type ChannelViewProps = {
  channel: ChannelData & { name: string };
  comments: CommentPage;
  /** `?comment=` の書き込みを含む、最新ではないページを表示しているか。 */
  past: boolean;
  targetId?: string;
  now: string;
  canBeAnonymous: boolean;
};

/**
 * 開いているチャンネル（CH-02）。チャンネルごとに `key` を分けて使う。
 * `?comment=` の指定が変わると会話は作り直すが、匿名の設定は同じチャンネルの中では保つ。
 * 作り直しでオフに戻ると、続けて名前で書き込んでしまうため。
 */
export function ChannelView(props: ChannelViewProps) {
  const [anonymous, setAnonymous] = useState(false);
  return <Conversation key={props.targetId ?? ""} {...props} anonymous={anonymous} onAnonymousChange={setAnonymous} />;
}

/**
 * チャンネルの会話（docs/DESIGN.md §9.22）。見出し・書き込みの一覧（古い順）・画面の下に固定した入力欄を並べる。
 *
 * - 開いたときは最新の書き込みまで移動する。`targetId` があれば、その書き込みへ移動してフォーカスを移す。
 * - 書き込み・削除の後は、その書き込みを画面に反映し、あわせて画面を取得し直す（一覧の並びと、チャンネルの版番号・
 *   削除の確認の件数を最新にするため）。読み込み済みの古い書き込みは残す。
 * - 版番号はほかの人の書き込みでも進むため、チャンネルの削除・非表示のダイアログを開くときに取得し直す。
 */
function Conversation({ channel, comments, past, targetId, now, canBeAnonymous, anonymous, onAnonymousChange }: ChannelViewProps & {
  anonymous: boolean;
  onAnonymousChange: (anonymous: boolean) => void;
}) {
  const router = useRouter();
  const flash = useFlash("channel-title");
  const section = useRef<HTMLElement>(null);
  const nextMove = useRef<NextMove | null>(null);
  const [thread, setThread] = useState(() => threadOf(comments));
  const [status, setStatus] = useState(flash.spokenOnly ? "" : flash.text);
  // 書き込みの成功は、一覧に加わることで見て分かるため、画面には案内を出さず読み上げだけで伝える。
  const [spoken, setSpoken] = useState("");
  const [infoOpen, setInfoOpen] = useState(false);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, startRefresh] = useTransition();

  // 画面を取得し直したら、届いたページを表示中の書き込みに反映する。
  if (thread.snapshot !== comments) setThread(refreshThread(thread, comments));

  const refresh = () => startRefresh(() => router.refresh());

  useEffect(() => {
    if (!flash.spokenOnly) return;
    // 文字の入った領域を後から加えても読み上げられないことがあるため、空の領域を置いてから文字を入れる。
    const timer = setTimeout(() => setSpoken(flash.text), 100);
    return () => clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (!targetId) {
      // 入力欄は画面の下に固定しているため、チャンネルの末尾（入力欄の下端）を画面の下にそろえる。
      section.current?.scrollIntoView({ block: "end" });
      return;
    }
    const target = document.getElementById(commentElementId(targetId));
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
  }, [targetId]);

  useLayoutEffect(() => {
    const move = nextMove.current;
    nextMove.current = null;
    if (move?.type === "end") section.current?.scrollIntoView({ block: "end" });
    if (move?.type === "comment") {
      const target = document.getElementById(commentElementId(move.id));
      target?.scrollIntoView({ block: move.block });
      target?.focus({ preventScroll: true });
    }
  }, [thread]);

  /** 1件の書き込みを読み直して反映する。 */
  async function reload(commentId: string, move: NextMove | null = null): Promise<boolean> {
    const result = await get<ChannelCommentView>(`/api/v1/channel-comments/${encodeURIComponent(commentId)}`);
    if (!result) return false;
    nextMove.current = move;
    setThread((current) => ({ ...current, items: mergeComments(current.items, [result.data]) }));
    return true;
  }

  async function posted(commentId: string, alias: string | null) {
    const message = alias ? `匿名#${alias} として書き込みました。` : "書き込みました。";
    if (past || targetId) {
      // 過去のページを表示しているときは、間の書き込みが抜けるため、最新の書き込みを開き直す。
      // 指定の書き込みが最新のページにあっても、書き込みが増えると取得し直したときに過去のページへ移るため、同じく開き直す。
      setFlash(message, { spokenOnly: true });
      router.push(`/channels/${channel.id}`);
      return;
    }
    setStatus("");
    // 続けて書き込んでも読み上げるよう、いったん空にしてから入れ直す。
    setSpoken("");
    await reload(commentId, { type: "end" });
    setSpoken(message);
    refresh();
  }

  /** 削除した書き込みは、読み直しの失敗で案内やフォーカスが抜けないよう、画面で跡に差し替える（だれが取得しても同じ形になる）。 */
  function deleted(comment: ChannelCommentView) {
    nextMove.current = { type: "comment", id: comment.id, block: "nearest" };
    setThread((current) => ({
      ...current,
      items: current.items.map((item) => item.id !== comment.id ? item : {
        ...item, publicationState: "deleted", writer: null, body: null, version: null,
        capabilities: { canDelete: false, canReport: false, canHide: false, canRestore: false, canRevealWriter: false },
      }),
    }));
    setStatus("コメントを削除しました。");
    refresh();
  }

  async function loadOlder() {
    const cursor = thread.nextCursor;
    if (!cursor || loading) return;
    setLoading(true);
    setLoadError(false);
    const query = new URLSearchParams({ limit: String(pageLimit), cursor });
    const result = await get<{ items: ChannelCommentView[] }>(`/api/v1/channels/${channel.id}/comments?${query}`);
    setLoading(false);
    if (!result) {
      setLoadError(true);
      return;
    }
    // 上に加えた分だけ位置がずれるため、今まで先頭だった書き込みを画面の上に置き直す。
    const first = thread.items[0];
    if (first) nextMove.current = { type: "comment", id: first.id, block: "start" };
    // 読み込みの間に最新のページからやり直していたら、間が抜けるため加えない。
    setThread((current) => current.nextCursor !== cursor ? current : {
      ...current, items: mergeComments(current.items, result.data.items), nextCursor: result.nextCursor,
    });
  }

  const { builtin, capabilities, creator, description, name, version } = channel;
  const hidden = channel.publicationState === "hidden";
  const canModerate = capabilities.canHide || capabilities.canRestore;
  const others = channel.deletionImpact?.otherWritersCommentCount ?? 0;
  const closeDialog = () => setDialog(null);

  return (
    <section ref={section} className={styles.channel} aria-labelledby="channel-title">
      <BackLink />
      <header className={styles.channelHead}>
        <div className={styles.channelHeadText}>
          <h1 id="channel-title" tabIndex={-1} className={styles.channelTitle}>
            <HashIcon size={20} className={styles.titleHash} />{name}
          </h1>
          {description ? <p className={styles.channelDescription}>{description}</p> : null}
        </div>
        {hidden ? <StatusBadge tone="neutral">非表示</StatusBadge> : null}
        <button type="button" className={styles.infoButton} aria-expanded={infoOpen}
          aria-controls={infoOpen ? "channel-info" : undefined} onClick={() => setInfoOpen(!infoOpen)}>
          <InfoIcon size={20} /><VisuallyHidden>チャンネルの情報</VisuallyHidden>
        </button>
        {canModerate || capabilities.canDelete || capabilities.canRevealWriter || capabilities.canReport ? (
          <MoreMenu label="チャンネルのその他の操作">
            {capabilities.canDelete ? (
              <MenuButton danger dialog onSelect={(back) => {
                refresh();
                setDialog({ type: "delete", back });
              }}>チャンネルを削除</MenuButton>
            ) : null}
            {canModerate ? (
              <MenuButton danger={capabilities.canHide} dialog onSelect={(back) => {
                refresh();
                setDialog({ type: "visibility", back });
              }}>{capabilities.canHide ? "チャンネルを非表示にする" : "チャンネルを復元する"}</MenuButton>
            ) : null}
            {capabilities.canRevealWriter ? (
              <MenuButton dialog onSelect={(back) => setDialog({ type: "reveal", back })}>ユーザーを確認</MenuButton>
            ) : null}
            {capabilities.canReport ? (
              <MenuButton dialog onSelect={(back) => setDialog({ type: "report", back })}>チャンネルを通報</MenuButton>
            ) : null}
          </MoreMenu>
        ) : null}
      </header>
      {infoOpen ? (
        <dl id="channel-info" className={styles.channelInfo}>
          {description ? <div><dt>説明</dt><dd>{description}</dd></div> : null}
          <div>
            <dt>作成</dt>
            <dd>{builtin || !creator ? "学校が用意したチャンネル（削除できません）" : (
              <><WriterName writer={creator} />・{channel.createdAt ? fullLabel(channel.createdAt) : null}</>
            )}</dd>
          </div>
        </dl>
      ) : null}
      {hidden ? (
        <p className={styles.hiddenNote}>
          このチャンネルは管理者により非表示になっています。一覧には表示されず、内容は作成者と権限のある管理者だけに表示されます。
        </p>
      ) : null}
      <StatusNote text={status} />
      <VisuallyHidden role="status">{spoken}</VisuallyHidden>

      <h2 className={styles.threadTitle}><VisuallyHidden>書き込み</VisuallyHidden></h2>
      {loadError ? <p className={styles.loadError} role="alert">読み込めませんでした。もう一度お試しください。</p> : null}
      {thread.nextCursor ? (
        <p className={styles.more}>
          <Button type="button" variant="secondary" compact aria-disabled={loading || undefined} onClick={loadOlder}>
            {loading ? "読み込み中…" : "以前の書き込みを表示"}
          </Button>
        </p>
      ) : null}
      {thread.items.length === 0 ? (
        <p className={styles.empty}>まだ書き込みはありません。{capabilities.canComment ? "最初の書き込みをしてみましょう。" : ""}</p>
      ) : (
        <ol className={styles.days}>
          {groupByDay(thread.items).map((day) => (
            <Fragment key={day.key}>
              <li className={styles.day}><span>{dayHeading(day.comments[0].createdAt, now)}</span></li>
              {day.comments.map((comment, index) => (
                <CommentItem key={comment.id} comment={comment} continued={continuesGroup(day.comments[index - 1], comment)}
                  targeted={comment.id === targetId} onReload={reload} onDeleted={deleted} onStatus={setStatus} />
              ))}
            </Fragment>
          ))}
        </ol>
      )}
      {past ? (
        <p className={styles.more}><Link href={`/channels/${channel.id}`}>最新の書き込みを表示</Link></p>
      ) : null}

      {capabilities.canComment ? (
        <Composer channelId={channel.id} channelName={name} myAlias={channel.myAlias} canBeAnonymous={canBeAnonymous}
          anonymous={anonymous} onAnonymousChange={onAnonymousChange} onPosted={posted} onClosed={refresh} />
      ) : (
        <p className={styles.composerUnavailable}>
          {channel.publicationState === "public" ? profileHiddenNotice : "このチャンネルには書き込めません。"}
        </p>
      )}

      {capabilities.canDelete && version !== null ? (
        <DeleteDialog open={dialog?.type === "delete"} onClose={closeDialog} returnFocus={dialog?.back} target="channel"
          id={channel.id} version={version} label="チャンネルを削除" subject={`#${name}`}
          description={`削除すると、チャンネルとすべての書き込みが表示されなくなり、元に戻せません。${
            others > 0 ? `ほかの人の書き込み ${others}件も表示されなくなります。` : ""}`}
          onConflict={refresh} refreshing={refreshing}
          onDeleted={() => {
            setFlash(`チャンネル「${name}」を削除しました。`);
            router.replace("/channels");
          }} />
      ) : null}
      {canModerate && version !== null ? (
        <VisibilityDialog open={dialog?.type === "visibility"} onClose={closeDialog} returnFocus={dialog?.back} target="channel"
          id={channel.id} kind="チャンネル" version={version} visibility={capabilities.canHide ? "hidden" : "public"}
          onStatus={(text) => setStatus(capabilities.canHide ? `${text}一覧には表示されません。` : text)} />
      ) : null}
      {capabilities.canReport ? (
        <ReportDialog open={dialog?.type === "report"} onClose={closeDialog} returnFocus={dialog?.back} type="channel"
          id={channel.id} label={`#${name}`} />
      ) : null}
      {capabilities.canRevealWriter && creator?.anonymous ? (
        <RevealWriterDialog open={dialog?.type === "reveal"} onClose={closeDialog} returnFocus={dialog?.back}
          channelId={channel.id} alias={creator.alias} />
      ) : null}
    </section>
  );
}
