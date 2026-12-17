"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { GraduationCandidate } from "@/admin/graduation";
import { ConfirmDialog } from "@/components/dialog/ConfirmDialog";
import { Button, FieldError, FieldLegend } from "@/components/ui";
import manageStyles from "../manage.module.css";
import { OutcomeAlert, type OutcomeAlertMessage } from "../outcome-alert";
import styles from "../review.module.css";
import { outcomeMessage } from "../submit-outcome";
import { useSubmission } from "../use-submission";
import { graduationPath } from "./graduation-path";
import { nameLabel, stateLabel, type GraduationState } from "./labels";

/** 指定できる区分。卒業生の卒業予定はない。 */
const states: readonly GraduationState[] = [
  { baseRole: "student", isGraduating: false },
  { baseRole: "student", isGraduating: true },
  { baseRole: "alumni", isGraduating: false },
];

/** 選択した利用者の卒業区分を、確認のうえ指定した区分へ修正する（AD-13、API-GR-03）。 */
export function CorrectionPanel({ candidate }: { candidate: GraduationCandidate }) {
  const router = useRouter();
  const id = useId();
  const [choice, setChoice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [alert, setAlert] = useState<OutcomeAlertMessage | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<{ label: string; batchId: string | null } | null>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const { sending, submit } = useSubmission("/api/v1/admin/graduation/corrections", ["corrected"]);

  useEffect(() => {
    if (done) result.current?.focus();
  }, [done]);

  const current = stateLabel(candidate);
  const target = states.find((state) => stateLabel(state) === choice && choice !== current) ?? null;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setAlert(null);
    setError(target ? null : "修正後の区分を選択してください。");
    if (target) setConfirming(true);
  }

  async function onConfirm() {
    setConfirming(false);
    if (!target) return;
    const outcome = await submit({
      userId: candidate.userId, expectedVersion: candidate.version,
      baseRole: target.baseRole, isGraduating: target.isGraduating, confirmed: true,
    });
    if (!outcome) return;
    if (outcome.kind === "done") {
      setDone({ label: stateLabel(target), batchId: outcome.resourceId });
      setChoice(null);
      router.refresh();
      return;
    }
    setDone(null);
    setAlert(outcomeMessage(outcome.kind, "区分の修正"));
  }

  return (
    <>
      {done ? <p ref={result} className={styles.success} role="status" tabIndex={-1}>区分を「{done.label}」に修正しました。</p> : null}
      {done?.batchId ? (
        <p className={styles.sideLink}><Link href={graduationPath("history", { batchId: done.batchId })}>この変更の履歴を見る</Link></p>
      ) : null}
      <form className={styles.actionForm} onSubmit={onSubmit} noValidate aria-label="区分の修正">
        <OutcomeAlert alert={alert} />
        <fieldset className={manageStyles.choices} role="radiogroup" aria-describedby={error ? `${id}-error` : undefined}>
          <FieldLegend required>修正後の区分</FieldLegend>
          {states.map((state) => {
            const label = stateLabel(state);
            return (
              <label key={label} className={manageStyles.check}>
                <input
                  type="radio" name={`${id}-state`} value={label}
                  checked={choice === label && label !== current} disabled={sending || label === current}
                  onChange={() => { setChoice(label); setError(null); }}
                />
                {label}{label === current ? "（現在の区分）" : ""}
              </label>
            );
          })}
        </fieldset>
        {error ? <FieldError id={`${id}-error`} role="alert">{error}</FieldError> : null}
        <Button type="submit" className={styles.fullButton} disabled={sending}>{sending ? "修正中…" : "区分を修正する"}</Button>
      </form>

      <ConfirmDialog
        open={confirming}
        title="区分を修正しますか？"
        confirmLabel="区分を修正する"
        tone="primary"
        onConfirm={onConfirm}
        onClose={() => setConfirming(false)}
      >
        <p>対象：{nameLabel(candidate.displayName)}（ID：{candidate.userId}）</p>
        <p>{current} → {target ? stateLabel(target) : ""}</p>
        <p>投稿・プロフィール・管理権限はそのままです。変更前後と実行者を履歴に残します。</p>
      </ConfirmDialog>
    </>
  );
}
