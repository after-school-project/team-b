"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  closeDialog, DialogActions, DialogError, DialogSubject, DialogText, DialogTitle, ModalDialog,
} from "@/components/dialog/ModalDialog";
import { Button, Field, FieldError, FieldHint, FieldLabel, Select, TextArea } from "@/components/ui";
import { reportDetailMaxLength, reportReasonLabels, reportReasons, reportTargetLabels, reportTargetTypes } from "@/reports/labels";
import styles from "./ReportDialog.module.css";

type ReportReason = (typeof reportReasons)[number];
export type ReportTarget = (typeof reportTargetTypes)[number];

export type ReportDialogProps = {
  open: boolean;
  onClose: () => void;
  /** 閉じた後にフォーカスを戻す先（「…」）。 */
  returnFocus?: () => void;
  type: ReportTarget;
  id: string;
  /** 対象を示す文（質問のタイトル、「名前：本文の冒頭」、表示名など）。 */
  label: string;
  /** 対象の種類の名前。既定は対象の種類（API の type）の名前。回答等では「回答」「コメント」「返信」を渡す。 */
  kind?: string;
};

/**
 * MD-01 通報ダイアログ（docs/DESIGN.md §9.20、API-MD-01）。
 * 同じダイアログの中で「入力」「送信前の確認」「受付完了」の3段階を切り替える。
 * - フォーカスは、入力では通報理由、確認・完了では見出しに移す。閉じると `returnFocus`（「…」）へ戻す。
 * - 送信は確認の段階の「通報を送信」だけで行う。結果を確認できなかったときは、同じ Idempotency-Key で送り直せる。
 * - 受付の後に開き直したときは、入力からやり直す。
 */
export function ReportDialog({ open, onClose, returnFocus, type, id, label, kind = reportTargetLabels[type] }: ReportDialogProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const reasonField = useRef<HTMLSelectElement>(null);
  const detailField = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const fieldId = useId();
  const [step, setStep] = useState<"input" | "confirm" | "done">("input");
  const [reason, setReason] = useState<ReportReason | "">("");
  const [detail, setDetail] = useState("");
  const [error, setError] = useState<{ field?: "reason" | "detail"; message: string } | null>(null);
  const [sending, setSending] = useState(false);
  const length = [...detail].length;

  // 段階を切り替えたら、入力では通報理由、確認・完了では見出しへフォーカスを移す（開いたときは ModalDialog が通報理由へ移す）。
  const moved = useRef(false);
  useEffect(() => {
    if (!open) {
      moved.current = false;
      return;
    }
    if (!moved.current) {
      moved.current = true;
      return;
    }
    if (step === "input") reasonField.current?.focus();
    else heading.current?.focus();
  }, [open, step]);

  function close() {
    // 次に開いたときは入力からやり直す（受付の後は内容も消す）。
    if (step === "done") {
      setReason("");
      setDetail("");
    }
    setStep("input");
    setError(null);
    onClose();
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reason) {
      // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
      flushSync(() => setError({ field: "reason", message: "通報理由を選択してください。" }));
      reasonField.current?.focus();
      return;
    }
    if (length > reportDetailMaxLength || (reason === "other" && detail.trim() === "")) {
      flushSync(() => setError({ field: "detail", message: length > reportDetailMaxLength
        ? "詳細は500文字以内で入力してください。" : "その他を選ぶ場合は詳細を入力してください。" }));
      detailField.current?.focus();
      return;
    }
    setError(null);
    setStep("confirm");
  }

  async function send() {
    if (inFlight.current || step !== "confirm") return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    const body = JSON.stringify({ target: { type, id }, reason, detail, confirmed: true });
    const key = pending.current?.body === body ? pending.current.key : crypto.randomUUID();
    pending.current = { body, key };
    try {
      const response = await fetch("/api/v1/reports", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
      });
      const result = await response.json().catch(() => null) as { data?: { received?: unknown; receivedAt?: unknown } } | null;
      if (response.status === 201 && result?.data?.received === true && typeof result.data.receivedAt === "string") {
        pending.current = null;
        setStep("done");
      } else if (response.ok || response.status >= 500 || result === null) {
        throw new Error("Report receipt unavailable");
      } else {
        pending.current = null;
        setError({ message: [401, 403, 404].includes(response.status)
          ? "現在この対象を通報できません。画面を再読み込みしてください。" : "通報を受け付けられませんでした。入力内容を確認してください。" });
      }
    } catch {
      setError({ message: "受付結果を確認できませんでした。内容を変えずにもう一度送信すると、同じ通報として確認します。" });
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  const title = step === "done" ? "通報を受け付けました" : step === "confirm" ? "通報内容の確認" : `${kind}を通報`;
  const errorId = `${fieldId}-error`;

  return (
    <ModalDialog open={open} onClose={close} returnFocus={returnFocus} labelledBy={`${fieldId}-heading`}
      initialFocus={reasonField} busy={sending}>
      <DialogTitle id={`${fieldId}-heading`} ref={heading} tabIndex={-1}>{title}</DialogTitle>
      {step === "input" ? (
        <form className={styles.form} onSubmit={confirm} noValidate>
          <DialogSubject>{kind} · {label}</DialogSubject>
          <Field>
            <FieldLabel htmlFor={`${fieldId}-reason`} required>通報理由</FieldLabel>
            <Select ref={reasonField} id={`${fieldId}-reason`} required value={reason}
              aria-invalid={error?.field === "reason" || undefined}
              aria-describedby={error?.field === "reason" ? errorId : undefined}
              onChange={(event) => { setReason(event.target.value as ReportReason | ""); setError(null); }}>
              <option value="">理由を選択</option>
              {reportReasons.map((code) => <option key={code} value={code}>{reportReasonLabels[code]}</option>)}
            </Select>
            {error?.field === "reason" ? <FieldError id={errorId}>{error.message}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${fieldId}-detail`} required={reason === "other"} optional={reason !== "other"}>詳細</FieldLabel>
            <TextArea ref={detailField} id={`${fieldId}-detail`} rows={4} value={detail}
              required={reason === "other"} aria-invalid={error?.field === "detail" || undefined}
              aria-describedby={`${fieldId}-length${error?.field === "detail" ? ` ${errorId}` : ""}`}
              onChange={(event) => { setDetail(event.target.value); setError(null); }} />
            <FieldHint id={`${fieldId}-length`}>{reportDetailMaxLength}文字以内（{length}文字）</FieldHint>
            {error?.field === "detail" ? <FieldError id={errorId}>{error.message}</FieldError> : null}
          </Field>
          <DialogActions>
            <Button type="button" variant="secondary" onClick={(event) => closeDialog(event.currentTarget)}>キャンセル</Button>
            <Button type="submit">送信前の確認へ</Button>
          </DialogActions>
        </form>
      ) : step === "confirm" ? (
        <div className={styles.form} aria-busy={sending}>
          <dl className={styles.summary}>
            <div><dt>対象</dt><dd>{kind} · {label}</dd></div>
            <div><dt>理由</dt><dd>{reason && reportReasonLabels[reason]}</dd></div>
            {detail.trim() ? <div><dt>詳細</dt><dd className={styles.detail}>{detail}</dd></div> : null}
          </dl>
          <DialogText>送信後は内容を変更したり、取り下げたりできません。</DialogText>
          {error ? <DialogError>{error.message}</DialogError> : null}
          <DialogActions>
            <Button variant="secondary" type="button" pending={sending}
              onClick={() => { setError(null); setStep("input"); }}>入力に戻る</Button>
            <Button type="button" pending={sending} onClick={() => void send()}>
              {sending ? "送信中…" : "通報を送信"}
            </Button>
          </DialogActions>
        </div>
      ) : (
        <DialogActions>
          <Button type="button" onClick={(event) => closeDialog(event.currentTarget)}>閉じる</Button>
        </DialogActions>
      )}
    </ModalDialog>
  );
}
