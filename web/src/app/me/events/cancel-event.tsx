"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { sendMutation, SubmitError, type PendingMutation } from "@/app/events/mutation-client";
import eventStyles from "@/app/events/events.module.css";
import {
  closeDialog, DialogActions, DialogError, DialogForm, DialogSubject, DialogText, DialogTitle, ModalDialog,
} from "@/components/dialog/ModalDialog";
import { Button, Field, FieldHint, FieldLabel, TextArea } from "@/components/ui";

/**
 * 再取得の後に現れる要素へフォーカスを移す。中止の案内の見出しは、確定した後の再取得で初めて描画されるため、
 * 現れるまで待つ（描画されないまま5秒たったら諦める）。
 */
function focusWhenRendered(id: string) {
  const target = document.getElementById(id);
  if (target) {
    target.focus();
    return;
  }
  const observer = new MutationObserver(() => {
    const element = document.getElementById(id);
    if (!element) return;
    observer.disconnect();
    window.clearTimeout(timer);
    element.focus();
  });
  const timer = window.setTimeout(() => observer.disconnect(), 5000);
  observer.observe(document.body, { childList: true, subtree: true });
}

/** 中止理由の上限（API設計書 §3 Reason、`reasonMaxLength` と同じ）。 */
const reasonMaxLength = 1000;

/**
 * EV-04 の主催者による中止（API-EV-12。docs/DESIGN.md §8.4・§9.12）。控えめな危険のボタンから、中止理由（任意）の入力欄を含む
 * 最終確認のダイアログを開き、確定後に詳細を再取得する。中止後は状態・理由を変更できないことと、審査中の編集申請が自動で
 * 取り下げられることを確定前に示す。最初のフォーカスは「キャンセル」。閉じたときは開いたボタンへ戻し、確定できたときは
 * `doneFocusId` の見出し（開催中止の案内）へ移す（中止の後はボタンがなくなるため）。
 */
export function CancelEvent({ eventId, version, subject, hasPendingEdit, doneFocusId }: {
  eventId: string;
  /** 本体の版。 */
  version: number;
  subject: string;
  hasPendingEdit: boolean;
  /** 確定した後にフォーカスを移す要素の ID（`tabIndex={-1}` の見出し）。 */
  doneFocusId: string;
}) {
  const router = useRouter();
  const opener = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const pending = useRef<PendingMutation | null>(null);
  const done = useRef(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const reason = new FormData(form).get("reason");
    setError(null);
    setBusy(true);
    try {
      await sendMutation(`/api/v1/events/${encodeURIComponent(eventId)}/cancellation`, {
        expectedVersion: version,
        confirmed: true,
        reason: typeof reason === "string" && reason.trim() ? reason : null,
      }, pending);
      done.current = true;
      closeDialog(form);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof SubmitError ? reason.message : "処理に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button ref={opener} type="button" variant="dangerQuiet" aria-haspopup="dialog" onClick={() => {
        setError(null);
        setOpen(true);
      }}>
        開催を中止する
      </Button>
      <ModalDialog open={open} onClose={() => setOpen(false)} labelledBy={titleId} describedBy={descriptionId}
        initialFocus={cancel} busy={busy}
        returnFocus={() => {
          if (!done.current) {
            opener.current?.focus();
            return;
          }
          done.current = false;
          focusWhenRendered(doneFocusId);
        }}>
        <DialogForm onSubmit={confirm}>
          <DialogTitle id={titleId}>開催を中止する</DialogTitle>
          <DialogSubject>{subject}</DialogSubject>
          <DialogText id={descriptionId}>
            中止すると、一覧と詳細に「開催中止」と表示されます。中止したイベントは再開できず、内容と中止理由も変更できません。
            {hasPendingEdit ? "審査中の編集申請は自動で取り下げられます。" : ""}
          </DialogText>
          <Field>
            <FieldLabel htmlFor={reasonId}>中止理由（任意）</FieldLabel>
            <TextArea id={reasonId} name="reason" rows={3} maxLength={reasonMaxLength} readOnly={busy}
              className={eventStyles.reasonInput} aria-describedby={`${reasonId}-hint`} />
            <FieldHint id={`${reasonId}-hint`}>
              イベントの詳細に表示されます。{reasonMaxLength}文字まで。確定後は変更できません。
            </FieldHint>
          </Field>
          {error ? <DialogError>{error}</DialogError> : null}
          <DialogActions>
            <Button ref={cancel} type="button" variant="secondary" pending={busy} onClick={(event) => closeDialog(event.currentTarget)}>
              キャンセル
            </Button>
            <Button type="submit" variant="danger" pending={busy}>{busy ? "処理中…" : "中止する"}</Button>
          </DialogActions>
        </DialogForm>
      </ModalDialog>
    </>
  );
}
