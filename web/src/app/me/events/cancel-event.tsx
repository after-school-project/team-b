"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { sendMutation, SubmitError, type PendingMutation } from "@/app/events/mutation-client";
import styles from "./page.module.css";

/** 中止理由の上限（API設計書 §3 Reason、`reasonMaxLength` と同じ）。 */
const reasonMaxLength = 1000;

/**
 * EV-04 の主催者による中止（API-EV-12）。最終確認のダイアログで任意の中止理由を入力し、確定後に詳細を再取得する。
 * 中止後は状態・理由を変更できないことと、審査中の編集申請が自動で取り下げられることを確定前に示す。
 */
export function CancelEvent({ eventId, version, subject, hasPendingEdit }: {
  eventId: string;
  /** 本体の版。 */
  version: number;
  subject: string;
  hasPendingEdit: boolean;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<PendingMutation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const reason = new FormData(event.currentTarget).get("reason");
    setError(null);
    setBusy(true);
    try {
      await sendMutation(`/api/v1/events/${encodeURIComponent(eventId)}/cancellation`, {
        expectedVersion: version,
        confirmed: true,
        reason: typeof reason === "string" && reason.trim() ? reason : null,
      }, pending);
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
        開催を中止する
      </button>
      <dialog ref={dialog} className={styles.confirmDialog} aria-labelledby="cancel-event-heading"
        aria-describedby="cancel-event-description" onCancel={(event) => { if (busy) event.preventDefault(); }}>
        <form onSubmit={confirm} className={styles.dialogContent}>
          <h2 id="cancel-event-heading">開催を中止する</h2>
          <p className={styles.dialogSubject}>{subject}</p>
          <p id="cancel-event-description">
            中止すると、一覧と詳細に「開催中止」と表示されます。中止したイベントは再開できず、内容と中止理由も変更できません。
            {hasPendingEdit ? "審査中の編集申請は自動で取り下げられます。" : ""}
          </p>
          <label className={styles.dialogField}>
            中止理由（任意）
            <textarea name="reason" maxLength={reasonMaxLength} disabled={busy} aria-describedby="cancel-event-reason-hint" />
            <span id="cancel-event-reason-hint" className={styles.fieldHint}>
              イベントの詳細に表示されます。{reasonMaxLength}文字まで。確定後は変更できません。
            </span>
          </label>
          {error ? <p className={styles.formError} role="alert">{error}</p> : null}
          <div className={styles.dialogActions}>
            <button autoFocus type="button" className={styles.quiet} disabled={busy}
              onClick={() => dialog.current?.close()}>キャンセル</button>
            <button type="submit" className={styles.danger} disabled={busy}>
              {busy ? "処理中…" : "中止する"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
