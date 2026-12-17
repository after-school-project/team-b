"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ConfirmDialog } from "@/components/dialog/ConfirmDialog";
import type { listAssigneeCandidates, loadCase } from "@/reports/case-reads";
import { casePriorities, casePriorityLabels, caseStatusLabels, caseStatuses } from "@/reports/labels";
import { Button, ChoiceChips, Field, FieldLabel, Select } from "@/components/ui";
import { ReasonField, reasonError } from "../../reason-field";
import styles from "../../review.module.css";
import { outcomeMessage } from "../../submit-outcome";
import { useSubmission } from "../../use-submission";
import reportStyles from "../reports.module.css";

type Case = Awaited<ReturnType<typeof loadCase>>;
type Candidate = Awaited<ReturnType<typeof listAssigneeCandidates>>["data"]["items"][number];
const statusOptions = caseStatuses.filter((status) => status !== "closed")
  .map((value) => ({ value, label: caseStatusLabels[value] }));
const priorityOptions = casePriorities.map((value) => ({ value, label: casePriorityLabels[value] }));

export function CaseOperations({ reportCase, candidates, children }: {
  reportCase: Case;
  candidates: Candidate[];
  children?: ReactNode;
}) {
  const router = useRouter();
  const url = `/api/v1/admin/report-cases/${reportCase.id}`;
  const patch = useSubmission(url, caseStatuses, "PATCH");
  const assign = useSubmission(`${url}/assignment`, caseStatuses);
  const addNote = useSubmission(`${url}/notes`, caseStatuses);
  const inFlight = useRef(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const noteId = useId();
  const assigneeId = useId();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [error, setError] = useState<{ message: string; reload: boolean } | null>(null);
  const [feedback, setFeedback] = useState("");
  const [minimumVersion, setMinimumVersion] = useState(0);
  const [refreshing, refresh] = useTransition();
  const busy = patch.sending || assign.sending || addNote.sending || refreshing || reportCase.version < minimumVersion;
  const canChange = reportCase.capabilities.canUpdate;

  useEffect(() => {
    if (error) errorRef.current?.focus();
    else if (feedback) feedbackRef.current?.focus();
  }, [error, feedback]);

  async function apply(operation: typeof patch, input: Record<string, unknown>, message: string) {
    if (inFlight.current || busy || !canChange) return;
    inFlight.current = true;
    setFeedback("");
    setError(null);
    try {
      const outcome = await operation.submit({ ...input, expectedVersion: reportCase.version });
      if (!outcome) return;
      if (outcome.kind !== "done") {
        setError(outcomeMessage(outcome.kind, "案件の更新"));
        return;
      }
      if (operation === addNote) setNote("");
      setFeedback(message);
      setMinimumVersion(reportCase.version + 1);
      refresh(() => router.refresh());
    } finally {
      inFlight.current = false;
    }
  }

  function saveCase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const status = data.get("status");
    const priority = data.get("priority");
    if (status === reportCase.status && priority === reportCase.priority) {
      setError(null);
      setFeedback("変更はありません。");
      return;
    }
    void apply(patch, { status, priority }, "対応状態と優先度を保存しました。");
  }

  function saveNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = reasonError(note, "対応メモ");
    // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
    flushSync(() => setNoteError(invalid));
    if (invalid) document.getElementById(noteId)?.focus();
    else void apply(addNote, { note }, "対応メモを追加しました。");
  }

  return (
    <>
      {feedback ? <p ref={feedbackRef} className={styles.success} role="status" tabIndex={-1}>{feedback}</p> : null}
      {error ? <div ref={errorRef} className={styles.alert} role="alert" tabIndex={-1}>
        <p>{error.message}</p>
        {error.reload ? <Button variant="secondary" type="button" onClick={() => window.location.reload()}>最新の内容を読み込む</Button> : null}
      </div> : null}
      {!canChange ? <p className={styles.blocked}>対応済みの案件です。履歴と証拠を確認できます。</p> : (
        <>
          <form className={styles.actionForm} aria-label="対応状態と優先度" onSubmit={saveCase} key={reportCase.version}>
            <ChoiceChips name="status" legend="対応状態" options={statusOptions} defaultValue={reportCase.status} disabled={busy} />
            <ChoiceChips name="priority" legend="優先度" options={priorityOptions} defaultValue={reportCase.priority} disabled={busy} />
            <Button className={styles.fullButton} type="submit" disabled={busy}>状態・優先度を保存</Button>
          </form>
          {reportCase.capabilities.canAssign ? (
            <div className={reportStyles.opGroup}>
              <form className={styles.actionForm} aria-label="担当者" key={`assignment:${reportCase.version}:${candidates[0]?.userId ?? ""}`}
                onSubmit={(event) => {
                  event.preventDefault();
                  const selectedId = new FormData(event.currentTarget).get("assigneeId");
                  if (selectedId) void apply(assign, { assigneeId: selectedId }, "担当者を設定しました。");
                }}>
                <Field>
                  <FieldLabel htmlFor={assigneeId}>新しい担当者</FieldLabel>
                  <Select id={assigneeId} name="assigneeId" defaultValue="" disabled={busy || !candidates.length} required>
                    <option value="">担当者を選択</option>
                    {candidates.map((user) => (
                      <option key={user.userId} value={user.userId} disabled={user.userId === reportCase.assignee?.userId}>
                        {user.displayName ?? "表示名非公開"}（{user.userId}）
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button type="submit" variant="secondary" className={styles.fullButton} disabled={busy || !candidates.length}>担当者を設定</Button>
              </form>
              {children}
            </div>
          ) : null}
          {reportCase.capabilities.canAddNote ? (
            <form className={reportStyles.opGroup} aria-label="対応メモ" onSubmit={saveNote}>
              <ReasonField id={noteId} label="対応メモ" required="必須" help="案件の対応履歴に記録します。"
                value={note} error={noteError} disabled={busy} onChange={(value) => { setNote(value); setNoteError(null); }} />
              <Button type="submit" variant="secondary" className={styles.fullButton} disabled={busy}>対応メモを追加</Button>
            </form>
          ) : null}
          <div className={reportStyles.opGroup}>
            <Button type="button" variant="secondary" className={styles.fullButton} aria-haspopup="dialog" disabled={busy}
              onClick={() => setConfirmClose(true)}>対応済みにする</Button>
            <ConfirmDialog open={confirmClose} title="案件を対応済みにする" confirmLabel="対応済みにする" tone="primary"
              onClose={() => setConfirmClose(false)} onConfirm={() => {
                setConfirmClose(false);
                void apply(patch, { status: "closed" }, "案件を対応済みにしました。");
              }}>
              <p>完了後は閲覧専用になります。</p>
              {reportCase.handoffPending ? <p>あなたをこの案件の担当者として設定します。</p> : null}
            </ConfirmDialog>
          </div>
        </>
      )}
    </>
  );
}
