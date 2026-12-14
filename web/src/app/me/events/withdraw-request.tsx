"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { sendMutation, SubmitError, type PendingMutation } from "@/app/events/mutation-client";
import {
  closeDialog, DialogActions, DialogError, DialogForm, DialogSubject, DialogText, DialogTitle, ModalDialog,
} from "@/components/dialog/ModalDialog";
import { Button } from "@/components/ui";

/**
 * EV-05 の取り下げ（API-EV-10。docs/DESIGN.md §8.4・§9.12）。控えめな危険のボタンから最終確認のダイアログを開き、
 * 確定後に申請詳細を再取得する。最初のフォーカスは「キャンセル」。閉じたときは開いたボタンへ戻し、確定できたときは
 * `doneFocusId` の見出し（審査状況）へ移す（取り下げの後はボタンがなくなるため）。
 */
export function WithdrawEventRequest({ requestId, version, subject, doneFocusId }: {
  requestId: string;
  /** 申請の版。 */
  version: number;
  subject: string;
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

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setError(null);
    setBusy(true);
    try {
      await sendMutation(`/api/v1/me/event-requests/${encodeURIComponent(requestId)}/withdrawal`,
        { expectedVersion: version }, pending);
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
        申請を取り下げる
      </Button>
      <ModalDialog open={open} onClose={() => setOpen(false)} labelledBy={titleId} describedBy={descriptionId}
        initialFocus={cancel} busy={busy}
        returnFocus={() => {
          if (!done.current) {
            opener.current?.focus();
            return;
          }
          done.current = false;
          document.getElementById(doneFocusId)?.focus();
        }}>
        <DialogForm onSubmit={confirm}>
          <DialogTitle id={titleId}>申請を取り下げる</DialogTitle>
          <DialogSubject>{subject}</DialogSubject>
          <DialogText id={descriptionId}>
            この申請の審査を取り消します。取り下げた申請は履歴に残り、閲覧のみできます。再開やコピーはできません。
          </DialogText>
          {error ? <DialogError>{error}</DialogError> : null}
          <DialogActions>
            <Button ref={cancel} type="button" variant="secondary" pending={busy} onClick={(event) => closeDialog(event.currentTarget)}>
              キャンセル
            </Button>
            <Button type="submit" variant="danger" pending={busy}>{busy ? "処理中…" : "取り下げる"}</Button>
          </DialogActions>
        </DialogForm>
      </ModalDialog>
    </>
  );
}
