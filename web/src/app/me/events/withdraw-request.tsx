"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { sendMutation, SubmitError, type PendingMutation } from "@/app/events/mutation-client";
import styles from "./page.module.css";

/** EV-05 の取り下げ（API-EV-10）。最終確認のダイアログを開き、確定後に申請詳細を再取得する。 */
export function WithdrawEventRequest({ requestId, version, subject }: {
  requestId: string;
  /** 申請の版。 */
  version: number;
  subject: string;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<PendingMutation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await sendMutation(`/api/v1/me/event-requests/${encodeURIComponent(requestId)}/withdrawal`,
        { expectedVersion: version }, pending);
      dialog.current?.close();
      router.refresh();
    } catch (reason) {
      setError(reason instanceof SubmitError ? reason.message : "処理に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={styles.dangerQuiet} disabled={busy} onClick={() => dialog.current?.showModal()}>
        申請を取り下げる
      </button>
      <dialog ref={dialog} className={styles.confirmDialog} aria-labelledby="withdraw-heading"
        aria-describedby="withdraw-description" onCancel={(event) => { if (busy) event.preventDefault(); }}>
        <form onSubmit={confirm} className={styles.dialogContent}>
          <h2 id="withdraw-heading">申請を取り下げる</h2>
          <p className={styles.dialogSubject}>{subject}</p>
          <p id="withdraw-description">
            この申請の審査を取り消します。取り下げた申請は履歴に残り、閲覧のみできます。再開やコピーはできません。
          </p>
          {error ? <p className={styles.formError} role="alert">{error}</p> : null}
          <div className={styles.dialogActions}>
            <button autoFocus type="button" className={styles.quiet} disabled={busy}
              onClick={() => dialog.current?.close()}>キャンセル</button>
            <button type="submit" className={styles.danger} disabled={busy}>
              {busy ? "処理中…" : "取り下げる"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
