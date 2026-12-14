import Link from "next/link";
import type { ReactNode } from "react";
import { htmlDateTime } from "@/app/html-date-time";
import { RestrictedMarkdown } from "@/components/markdown/RestrictedMarkdown";
import { Avatar, StatusBadge } from "@/components/ui";
import type { QuestionView } from "@/qa/questions";
import { formatDateTime, resolutionLabels } from "../labels";
import styles from "./question.module.css";

export type QuestionDetailProps = {
  question: QuestionView;
  /** 回答・コメント・返信の全体の件数。 */
  responseCount: number;
  /** 投稿者の名前の右の「その他の操作」（…）。 */
  menu?: ReactNode;
  /** 投稿者の行の下の、操作の結果の案内。 */
  status?: ReactNode;
  /** 操作の帯（「質問にコメントする」・解決状態の切り替え）。 */
  actions?: ReactNode;
  /** 操作の帯の下（質問へのコメントの入力欄など）。 */
  children?: ReactNode;
};

/**
 * 質問の本体（QA-02。docs/DESIGN.md §9.4）。SNS で投稿を開いたときの形で、頭文字のアイコンと投稿者・状態ラベル・タイトル・
 * 本文・投稿日時・件数・操作の帯の順に置く。削除済み・閲覧できない強制非表示の質問は状態の案内だけを表示する。
 * 強制非表示の内容を表示できる本人・管理者には、非表示中であることを示す。
 */
export function QuestionDetail({ question, responseCount, menu, status, actions, children }: QuestionDetailProps) {
  if (question.content === null) {
    const deleted = question.publicationState === "deleted";
    return (
      <section className={styles.post} aria-labelledby="question-title">
        <h1 id="question-title" className={styles.withheldTitle}>質問</h1>
        <div className={styles.withheld}>
          <StatusBadge tone="neutral">{deleted ? "削除済み" : "非表示"}</StatusBadge>
          <p>{deleted ? "この質問は削除されました。" : "この質問は現在表示できません。"}</p>
        </div>
      </section>
    );
  }

  const { title, bodyMarkdown, category } = question.content;
  return (
    <article className={styles.post} aria-labelledby="question-title">
      <header className={styles.postHeader}>
        <Avatar name={question.author.displayName} />
        <p className={styles.postAuthor}>
          <Link className={styles.authorLink} href={`/users/${encodeURIComponent(question.author.userId)}`}>
            {question.author.displayName}
          </Link>
          <span className={styles.postAuthorSub}>質問者</span>
        </p>
        {menu}
      </header>
      {status}
      <p className={styles.badges}>
        <StatusBadge tone="info">{category.name}</StatusBadge>
        <StatusBadge tone={question.resolution === "resolved" ? "success" : "warning"}>
          {resolutionLabels[question.resolution]}
        </StatusBadge>
        {question.publicationState === "hidden" ? <StatusBadge tone="neutral">非表示</StatusBadge> : null}
      </p>
      <h1 id="question-title" className={styles.title}>{title}</h1>
      {question.publicationState === "hidden" ? (
        <p className={styles.hiddenNote}>
          この質問は管理者により非表示になっています。内容は本人と権限のある管理者だけに表示されます。
        </p>
      ) : null}
      <div className={styles.postBody}>
        <RestrictedMarkdown source={bodyMarkdown} headingLevel={2} preserveParagraphLineBreaks />
      </div>
      <p className={styles.postTime}>
        <time dateTime={htmlDateTime(question.createdAt)}>{formatDateTime(question.createdAt)}</time>
      </p>
      {/* 種類ごとの件数は取得していないため、全体の件数を示す（2026-12-14 承認者の決定。docs/DESIGN.md §9.4・§14）。 */}
      <p className={styles.stats}><span><strong>{responseCount}</strong>件の回答・コメント</span></p>
      {actions ? <div className={styles.actionBar}>{actions}</div> : null}
      {children}
    </article>
  );
}
