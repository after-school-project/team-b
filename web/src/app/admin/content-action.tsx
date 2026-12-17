"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui";
import { ReasonField, reasonError } from "./reason-field";
import styles from "./review.module.css";
import { outcomeMessage } from "./submit-outcome";
import { useSubmission } from "./use-submission";

/** 対象ごとの名前・送信先・理由の扱い（API設計書 §11）。お知らせの却下の理由は任意、イベントの却下の理由は必須。 */
const targets = {
  notice: {
    name: "お知らせ", requests: "/api/v1/admin/notice-requests", contents: "/api/v1/admin/notices",
    rejectionRequired: false,
    rejectionHelp: "却下した場合に限り、入力した理由を本人に通知します。",
    visibilityHelp: "",
    hideLead: "強制非表示にすると、お知らせ一覧と詳細に表示されなくなります。投稿者の編集や承認では解除されません。",
    restoreLead: "公開状態に戻すと、お知らせ一覧と詳細にふたたび表示されます。",
  },
  event: {
    name: "イベント", requests: "/api/v1/admin/event-requests", contents: "/api/v1/admin/events",
    rejectionRequired: true,
    rejectionHelp: "却下する場合に入力してください。入力した理由を本人に通知します。",
    visibilityHelp: "投稿者への個別の通知はありません。理由は操作ログに記録します。",
    hideLead: null,
    restoreLead: null,
  },
} as const;

const states = ["approved", "rejected", "hidden", "public"] as const;
const doneMessages: Record<(typeof states)[number], string> = {
  approved: "の申請を承認しました。",
  rejected: "の申請を却下しました。",
  hidden: "を強制非表示にしました。",
  public: "を公開状態に戻しました。",
};
type Action = "approve" | "reject" | "hidden" | "public";

/**
 * 右の面の操作（AD-05・AD-07。docs/DESIGN.md §9.13・§9.14）。申請の承認・却下と、公開状態の変更（強制非表示・復元）。
 * 操作の後は面の上に結果の案内を出し、案内へフォーカスを移す。確定したら画面を読み直して、状態のラベルと日時を更新する。
 * `children` は、操作できない理由などの案内（結果の案内と操作の間に置く）。
 */
export function ContentAction({ target, id, version, action, children }: {
  target: keyof typeof targets;
  id: string;
  version: number;
  /** できる操作。ないときは null（結果の案内だけを残す）。 */
  action: "review" | "hidden" | "public" | null;
  children?: ReactNode;
}) {
  const router = useRouter();
  const fieldId = useId();
  const feedback = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [alert, setAlert] = useState<ReturnType<typeof outcomeMessage> | null>(null);
  const [done, setDone] = useState<{ state: (typeof states)[number]; version: number } | null>(null);
  const config = targets[target];
  const review = action === "review";
  const { sending, submit } = useSubmission(
    review ? `${config.requests}/${id}/decision` : `${config.contents}/${id}/visibility`, states,
  );

  useEffect(() => {
    if (alert || done) feedback.current?.focus();
  }, [alert, done]);

  const label = review ? "却下の理由" : action === "hidden" ? "強制非表示の理由" : "復元の理由";
  const lead = action === "hidden" ? config.hideLead : action === "public" ? config.restoreLead : null;

  async function perform(chosen: Action) {
    if (sending || done?.version === version) return;
    // 必須の却下の理由は空でも確かめ、任意の理由は入力した場合だけ文字数を確かめる。
    const invalid = (chosen === "reject" && config.rejectionRequired) || (chosen !== "approve" && reason.trim())
      ? reasonError(reason, label) : null;
    // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
    flushSync(() => {
      setDone(null);
      setAlert(null);
      setError(invalid);
    });
    if (invalid) {
      document.getElementById(fieldId)?.focus();
      return;
    }
    const value = reason.trim() ? reason : null;
    const outcome = await submit(chosen === "approve" || chosen === "reject"
      ? { expectedVersion: version, decision: chosen, ...(chosen === "reject" ? { reason: value } : {}) }
      : { expectedVersion: version, visibility: chosen, reason: value });
    if (!outcome) return;
    if (outcome.kind === "done") {
      setReason("");
      setDone({ state: outcome.state, version });
      router.refresh();
      return;
    }
    setAlert(outcomeMessage(outcome.kind, review ? "審査" : "公開状態の変更"));
  }

  return (
    <>
      {done ? (
        <div ref={feedback} className={styles.success} role="status" tabIndex={-1}>{config.name}{doneMessages[done.state]}</div>
      ) : null}
      {alert ? (
        <div ref={feedback} className={styles.alert} role="alert" tabIndex={-1}>
          <p>{alert.message}</p>
          {alert.reload ? (
            <Button type="button" variant="secondary" onClick={() => window.location.reload()}>最新の内容を読み込む</Button>
          ) : null}
        </div>
      ) : null}
      {children}
      {action && done?.version !== version ? (
        <form className={styles.actionForm} aria-label={review ? `${config.name}の審査` : `${config.name}の公開状態の変更`}
          aria-busy={sending} onSubmit={(event) => event.preventDefault()}>
          {review ? (
            <Button type="button" wide className={styles.fullButton} disabled={sending} onClick={() => perform("approve")}>承認する</Button>
          ) : null}
          {lead ? <p className={styles.formLead}>{lead}</p> : null}
          <div className={review ? styles.rejection : styles.actionForm}>
            <ReasonField id={fieldId} label={label} required={review && config.rejectionRequired ? "却下時は必須" : undefined}
              help={review ? config.rejectionHelp : config.visibilityHelp}
              value={reason} error={error} disabled={sending} onChange={(value) => { setReason(value); setError(null); }} />
            <Button type="button" variant={action === "public" ? "primary" : "danger"} wide className={styles.fullButton}
              disabled={sending} onClick={() => perform(review ? "reject" : action)}>
              {review ? "却下する" : action === "hidden" ? "強制非表示にする" : "公開状態に戻す"}
            </Button>
          </div>
        </form>
      ) : null}
    </>
  );
}
