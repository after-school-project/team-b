"use client";

import Link from "next/link";
import { useState } from "react";
import { excerpt } from "@/app/excerpt";
import { htmlDateTime } from "@/app/html-date-time";
import { DeleteDialog } from "@/app/questions/[questionId]/delete-confirm";
import { VisibilityDialog } from "@/app/questions/[questionId]/visibility-action";
import type { ChannelCommentView, ChannelWriter } from "@/channels/views";
import { ExternalLinkIcon, UserIcon } from "@/components/icons/Icons";
import { ReportDialog } from "@/components/report/ReportDialog";
import { Avatar, MenuButton, MoreMenu, StatusBadge, VisuallyHidden } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { clockLabel, fullLabel, splitLinks, writerName } from "./format";
import { RevealWriterDialog } from "./reveal-writer-dialog";
import styles from "./channels.module.css";

/** 「…」から開くダイアログ。`back` は閉じたときに「…」へフォーカスを戻す関数。 */
export type OpenDialog = { type: "delete" | "visibility" | "report" | "reveal"; back: () => void } | null;

export const commentElementId = (commentId: string) => `comment-${commentId}`;

/** 本文。改行を保ち、URL は外部サイトと分かるリンクにする。HTML・Markdown は解釈しない。 */
function CommentBody({ text }: { text: string }) {
  return text.split("\n").map((line, index) => (
    <p key={index}>
      {splitLinks(line).map((part, partIndex) => part.href ? (
        <a key={partIndex} className={styles.externalLink} href={part.href} target="_blank" rel="noopener noreferrer">
          {part.text}
          <ExternalLinkIcon size={14} />
          <VisuallyHidden>（外部サイトが新しいタブで開きます）</VisuallyHidden>
        </a>
      ) : part.text)}
    </p>
  ));
}

/** 書き手の名前。匿名は記号だけ、名前のある人はプロフィールへのリンク。匿名の自分の書き込みには「（あなた）」を添える。 */
export function WriterName({ writer }: { writer: ChannelWriter }) {
  if (writer.anonymous) {
    return (
      <span className={styles.anonName}>
        {writerName(writer)}{writer.isSelf ? <span className={styles.you}>（あなた）</span> : null}
      </span>
    );
  }
  return (
    <Link className={styles.writerLink} href={`/users/${encodeURIComponent(writer.author.userId)}`}>{writer.author.displayName}</Link>
  );
}

/** 1件の書き込みと「…」の操作（docs/DESIGN.md §9.22）。操作の入口は、サーバーが返した `capabilities` で出し分ける。 */
export function CommentItem({ comment, continued, targeted, onReload, onDeleted, onStatus }: {
  comment: ChannelCommentView;
  /** 同じ書き手の続きの書き込み。名前とアイコンを省く。 */
  continued: boolean;
  /** 通報案件・通知から開いた書き込み。 */
  targeted: boolean;
  onReload: (commentId: string) => Promise<boolean>;
  onDeleted: (comment: ChannelCommentView) => void;
  onStatus: (text: string) => void;
}) {
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const { writer, body, version, capabilities } = comment;
  const elementId = commentElementId(comment.id);

  if (writer === null || body === null || version === null) {
    return (
      <li>
        <article id={elementId} tabIndex={-1} aria-label="コメント"
          className={cx(styles.comment, styles.groupStart, targeted && styles.targeted)}>
          <p className={styles.gone}>{comment.publicationState === "deleted" ? "削除されたコメント" : "表示できないコメント"}</p>
        </article>
      </li>
    );
  }

  const name = writerName(writer);
  const close = () => setDialog(null);
  const canModerate = capabilities.canHide || capabilities.canRestore;
  const hasMenu = canModerate || capabilities.canDelete || capabilities.canReport || capabilities.canRevealWriter;
  const time = (
    <time className={continued ? styles.gutterTime : styles.commentTime} dateTime={htmlDateTime(comment.createdAt)}
      title={fullLabel(comment.createdAt)}>{clockLabel(comment.createdAt)}</time>
  );

  return (
    <li>
      <article id={elementId} tabIndex={-1} aria-label={`${name}さんのコメント`}
        className={cx(styles.comment, !continued && styles.groupStart, targeted && styles.targeted)}>
        {continued ? time : writer.anonymous ? (
          <span className={styles.anonAvatar} aria-hidden="true"><UserIcon size={20} /></span>
        ) : <Avatar name={name} />}
        <div className={styles.commentMain}>
          {continued ? null : <p className={styles.commentMeta}><WriterName writer={writer} />{time}</p>}
          {comment.publicationState === "hidden" ? (
            <p className={styles.hiddenNote}>
              <StatusBadge tone="neutral">非表示</StatusBadge>
              管理者により非表示になっています。内容は本人と権限のある管理者だけに表示されます。
            </p>
          ) : null}
          <div className={styles.commentBody}><CommentBody text={body} /></div>
        </div>
        {hasMenu ? (
          <MoreMenu label={`${name}さんのコメントのその他の操作`} className={styles.commentMore}>
            {capabilities.canDelete ? (
              <MenuButton danger dialog onSelect={(back) => setDialog({ type: "delete", back })}>コメントを削除</MenuButton>
            ) : null}
            {canModerate ? (
              <MenuButton danger={capabilities.canHide} dialog onSelect={(back) => setDialog({ type: "visibility", back })}>
                {capabilities.canHide ? "コメントを非表示にする" : "コメントを復元する"}
              </MenuButton>
            ) : null}
            {capabilities.canRevealWriter ? (
              <MenuButton dialog onSelect={(back) => setDialog({ type: "reveal", back })}>ユーザーを確認</MenuButton>
            ) : null}
            {capabilities.canReport ? (
              <MenuButton dialog onSelect={(back) => setDialog({ type: "report", back })}>コメントを通報</MenuButton>
            ) : null}
          </MoreMenu>
        ) : null}
      </article>

      {capabilities.canDelete ? (
        <DeleteDialog open={dialog?.type === "delete"} onClose={close} returnFocus={dialog?.back} target="channel_comment"
          id={comment.id} version={version} label="コメントを削除" subject={excerpt(body)}
          description="削除すると、このコメントの本文は表示されなくなり、元に戻せません。削除したことは「削除されたコメント」と表示されます。"
          onDeleted={() => onDeleted(comment)} />
      ) : null}
      {canModerate ? (
        <VisibilityDialog open={dialog?.type === "visibility"} onClose={close} returnFocus={dialog?.back} target="channel_comment"
          id={comment.id} kind="コメント" version={version} visibility={capabilities.canHide ? "hidden" : "public"}
          onChanged={() => onReload(comment.id)} onStatus={onStatus} />
      ) : null}
      {capabilities.canReport ? (
        <ReportDialog open={dialog?.type === "report"} onClose={close} returnFocus={dialog?.back} type="channel_comment"
          id={comment.id} kind="コメント" label={`${name}：${excerpt(body)}`} />
      ) : null}
      {capabilities.canRevealWriter && writer.anonymous ? (
        <RevealWriterDialog open={dialog?.type === "reveal"} onClose={close} returnFocus={dialog?.back}
          channelId={comment.channelId} alias={writer.alias} />
      ) : null}
    </li>
  );
}
