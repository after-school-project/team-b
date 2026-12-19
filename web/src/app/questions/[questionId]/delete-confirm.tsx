"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import {
  closeDialog, DialogActions, DialogError, DialogForm, DialogSubject, DialogText, DialogTitle, ModalDialog,
} from "@/components/dialog/ModalDialog";
import { Button } from "@/components/ui";

/** 対象ごとのAPIのパスと、案内での呼び方。 */
const targets = {
  question: { path: "questions", noun: "この投稿" },
  response: { path: "responses", noun: "この投稿" },
  channel: { path: "channels", noun: "このチャンネル" },
  channel_comment: { path: "channel-comments", noun: "このコメント" },
} as const;

/**
 * 質問・回答等と、チャンネル・コメントの本人削除の確認（QA-02・CH-02、API-QA-06・11、API-CH-04・07。docs/DESIGN.md §9.4・§9.22）。「その他の操作」（…）の「（種類）を削除」から開く。
 * 最終確認のダイアログで「削除する」を選んだときだけ送信する。最初のフォーカスは「キャンセル」。
 *
 * - 表示した版番号と `confirmed: true` を送る。版番号が古ければ 409 で拒否され、画面の再読込を案内する。
 * - 結果を確認できなかった場合は、同じ Idempotency-Key で送り直し、同じ操作として結果を確認できるようにする。
 * - `onConflict` を渡すと、版番号が古かったときに画面を再読込せず、対象を取得し直して確認を示し直す（チャンネルの削除の件数）。
 * - 削除の可否は、表示に使った `capabilities.canDelete` ではなく、APIで再認可する。
 * - 削除できたら、閉じた後のフォーカスは `returnFocus` ではなく `onDeleted` に任せる（「…」は削除済みの表示に変わってなくなるため）。
 */
export function DeleteDialog({ open, onClose, returnFocus, target, id, version, label, subject, description, onDeleted,
  onConflict, refreshing = false }: {
  open: boolean;
  onClose: () => void;
  /** 削除せずに閉じたときのフォーカスの戻り先（「…」）。 */
  returnFocus?: () => void;
  target: keyof typeof targets;
  id: string;
  version: number;
  /** ダイアログの見出し（例：「質問を削除」）。 */
  label: string;
  /** 削除する投稿を示す文（質問のタイトル、回答等の冒頭など）。 */
  subject: string;
  /** 削除の結果の説明。子の投稿が残ることなど。 */
  description: string;
  /** 削除できたとき。ダイアログを閉じた後に呼ぶ。 */
  onDeleted: () => void;
  /** 版番号が古かったとき。対象を取得し直し、新しい `version`・`description` を渡す。 */
  onConflict?: () => void;
  /** 対象を取得し直している間。古い内容のまま確定できないようにする。 */
  refreshing?: boolean;
}) {
  const key = useRef<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const deleted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const headingId = useId();
  const descriptionId = useId();

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || refreshing) return;
    const form = event.currentTarget;
    key.current ??= crypto.randomUUID();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/${targets[target].path}/${encodeURIComponent(id)}/deletion`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key.current },
        body: JSON.stringify({ expectedVersion: version, confirmed: true }),
      });
      const result: { error?: { code?: string } } | null = await response.json().catch(() => null);
      if (response.ok) {
        key.current = null;
        deleted.current = true;
        closeDialog(form);
        return;
      }
      if (!result || response.status >= 500) throw new Error("Deletion result unavailable");
      key.current = null;
      const code = result.error?.code;
      if (response.status === 409 && code === "VERSION_CONFLICT") {
        if (onConflict) onConflict();
        setError(onConflict ? "確認の後に内容が更新されました。説明を確認して、もう一度「削除する」を選んでください。"
          : "内容が更新されています。画面を再読込して、最新の内容を確認してから削除してください。");
      } else if ([401, 403, 404].includes(response.status)) {
        setError(`現在${targets[target].noun}を削除できません。ログイン状態や、すでに削除されていないかを確認してください。`);
      } else {
        setError("削除できませんでした。時間をおいてもう一度お試しください。");
      }
    } catch {
      setError("削除の結果を確認できませんでした。もう一度「削除する」を選ぶと、同じ操作として確認できます。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalDialog open={open} labelledBy={headingId} describedBy={descriptionId} initialFocus={cancel} busy={busy}
      onClose={() => {
        setError("");
        onClose();
      }}
      returnFocus={() => {
        if (!deleted.current) {
          returnFocus?.();
          return;
        }
        deleted.current = false;
        onDeleted();
      }}>
      <DialogForm method="dialog" onSubmit={confirm} aria-busy={busy}>
        <DialogTitle id={headingId}>{label}</DialogTitle>
        <DialogSubject>{subject}</DialogSubject>
        <DialogText id={descriptionId}>{description}</DialogText>
        {error ? <DialogError>{error}</DialogError> : null}
        <DialogActions>
          <Button ref={cancel} type="button" variant="secondary" pending={busy}
            onClick={(event) => closeDialog(event.currentTarget)}>キャンセル</Button>
          <Button type="submit" variant="danger" pending={busy || refreshing}>
            {busy ? "削除中…" : "削除する"}
          </Button>
        </DialogActions>
      </DialogForm>
    </ModalDialog>
  );
}
