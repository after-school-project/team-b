"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { buttonClassName } from "@/components/ui";
import styles from "../admin.module.css";
import { ReasonField, reasonError } from "../reason-field";
import { outcomeMessage } from "../submit-outcome";
import { useSubmission } from "../use-submission";

const messages = {
  approved: "イベントの申請を承認しました。",
  rejected: "イベントの申請を却下しました。",
  hidden: "イベントを強制非表示にしました。",
  public: "イベントを公開状態に戻しました。",
} as const;
const states = ["approved", "rejected", "hidden", "public"] as const;
type Action = "approve" | "reject" | "hidden" | "public";

/**
 * イベントの審査（承認・却下）と公開状態の変更（強制非表示・復元）。却下の理由は必須で本人へ通知し、
 * 強制非表示・復元の理由は任意で通知しない（API設計書 §11）。
 */
export function EventAction({ id, version, action }: {
  id: string;
  version: number;
  action: "review" | "hidden" | "public" | null;
}) {
  const router = useRouter();
  const fieldId = useId();
  const feedback = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [alert, setAlert] = useState<ReturnType<typeof outcomeMessage> | null>(null);
  const [done, setDone] = useState<{ state: keyof typeof messages; version: number } | null>(null);
  const { sending, submit } = useSubmission(
    action === "review" ? `/api/v1/admin/event-requests/${id}/decision` : `/api/v1/admin/events/${id}/visibility`,
    states,
  );

  useEffect(() => {
    if (alert || done) feedback.current?.focus();
  }, [alert, done]);

  const review = action === "review";
  const label = review ? "却下の理由" : action === "hidden" ? "強制非表示の理由" : "復元の理由";

  async function perform(chosen: Action) {
    if (sending || done?.version === version) return;
    setDone(null);
    setAlert(null);
    // 却下の理由は必須、強制非表示・復元の理由は入力した場合だけ文字数を確認する。
    const invalid = chosen === "reject" || (chosen !== "approve" && reason.trim()) ? reasonError(reason, label) : null;
    setError(invalid);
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
      {done ? <div ref={feedback} className={styles.success} role="status" tabIndex={-1}>{messages[done.state]}</div> : null}
      {alert ? (
        <div ref={feedback} className={styles.formError} role="alert" tabIndex={-1}>
          <p>{alert.message}</p>
          {alert.reload ? <button type="button" className={buttonClassName({ variant: "secondary", wide: true })}
            onClick={() => window.location.reload()}>最新の内容を読み込む</button> : null}
        </div>
      ) : null}
      {action && done?.version !== version ? (
        <form className={styles.form} aria-label={review ? "イベントの審査" : "イベントの公開状態の変更"}
          aria-busy={sending} onSubmit={(event) => event.preventDefault()}>
          {review ? (
            <div className={styles.actions}>
              <button type="button" className={buttonClassName({ wide: true })} disabled={sending}
                onClick={() => perform("approve")}>承認する</button>
            </div>
          ) : null}
          <div className={review ? styles.rejection : undefined}>
            <ReasonField id={fieldId} label={label} required={review ? "却下時は必須" : "任意"}
              help={review ? "却下する場合に入力してください。入力した理由を本人に通知します。"
                : "投稿者への個別の通知はありません。理由は操作ログに記録します。"}
              value={reason} error={error} disabled={sending} onChange={(value) => { setReason(value); setError(null); }} />
            <div className={styles.actions}>
              <button type="button" className={buttonClassName({ variant: action === "public" ? "primary" : "danger", wide: true })}
                disabled={sending} onClick={() => perform(action === "review" ? "reject" : action)}>
                {review ? "却下する" : action === "hidden" ? "強制非表示にする" : "公開状態に戻す"}
              </button>
            </div>
          </div>
        </form>
      ) : null}
    </>
  );
}
