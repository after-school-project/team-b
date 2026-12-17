"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui";
import { OutcomeAlert, type OutcomeAlertMessage } from "../outcome-alert";
import { ReasonField, reasonError } from "../reason-field";
import styles from "../review.module.css";
import { outcomeMessage } from "../submit-outcome";
import { useSubmission } from "../use-submission";

const doneMessages = {
  approved: "再公開を承認しました。プロフィールは公開されました。",
  rejected: "再公開申請を却下しました。プロフィールは非表示のままです。",
} as const;

/** 再公開申請の承認・却下（AD-15。docs/DESIGN.md §9.19）。却下の理由は必須で、空のまま却下すると欄へフォーカスを移す。 */
export function ReviewActions({ reviewId, version, canReview }: {
  reviewId: string;
  /** 表示した申請の版番号。 */
  version: number;
  canReview: boolean;
}) {
  const router = useRouter();
  const reasonId = useId();
  const result = useRef<HTMLParagraphElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [alert, setAlert] = useState<OutcomeAlertMessage | null>(null);
  const [done, setDone] = useState<"approved" | "rejected" | null>(null);
  /** 送信中の操作。 */
  const [action, setAction] = useState<"approve" | "reject" | null>(null);
  const { sending, submit } = useSubmission(`/api/v1/admin/profile-reviews/${reviewId}/decision`, ["approved", "rejected"]);

  // 審査後は操作がなくなるため、フォーカスを結果へ移す。
  useEffect(() => {
    if (done) result.current?.focus();
  }, [done]);

  async function decide(decision: "approve" | "reject") {
    if (sending) return;
    const found = decision === "reject" ? reasonError(reason, "却下の理由") : null;
    // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
    flushSync(() => {
      setError(found);
      setAlert(null);
    });
    if (found) {
      document.getElementById(reasonId)?.focus();
      return;
    }
    setAction(decision);
    // 審査した版（表示した版番号）で確定する。表示後に本人が修正していれば409になる。
    const outcome = await submit({ expectedVersion: version, decision, ...decision === "reject" ? { reason } : {} });
    setAction(null);
    if (!outcome) return;
    if (outcome.kind === "done") {
      setDone(outcome.state);
      router.refresh();
      return;
    }
    if (outcome.kind === "invalid") setError("却下の理由を確認してください。");
    setAlert(outcomeMessage(outcome.kind, "審査"));
  }

  if (done) return <p ref={result} className={styles.success} role="status" tabIndex={-1}>{doneMessages[done]}</p>;
  if (!canReview) return null;
  return (
    <form className={styles.actionForm} aria-label="再公開の審査" aria-busy={sending} noValidate onSubmit={(event) => event.preventDefault()}>
      <OutcomeAlert alert={alert} />
      <Button type="button" className={styles.fullButton} disabled={sending} onClick={() => decide("approve")}>
        {action === "approve" ? "承認中…" : "承認する"}
      </Button>
      <div className={styles.rejection}>
        <ReasonField id={reasonId} label="却下の理由" required="却下時は必須" help="本人に通知されます。"
          value={reason} error={error} disabled={sending} onChange={(value) => {
            setReason(value);
            setError(null);
          }} />
        <Button type="button" variant="danger" className={styles.fullButton} disabled={sending} onClick={() => decide("reject")}>
          {action === "reject" ? "却下中…" : "却下する"}
        </Button>
      </div>
    </form>
  );
}
