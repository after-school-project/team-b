"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui";
import styles from "./ConfirmDialog.module.css";

export type ConfirmDialogProps = {
  open: boolean;
  /** 操作の目的。 */
  title: string;
  /** 対象と操作結果の説明。 */
  children: ReactNode;
  /** 確定ボタンの名前。「はい」ではなく操作を表す。 */
  confirmLabel: string;
  /** 操作せずに閉じるボタンの名前。既定は「キャンセル」。 */
  cancelLabel?: string;
  /** 確定ボタンの種類。非表示・削除などは `danger`（既定）。 */
  tone?: "danger" | "primary";
  onConfirm: () => void;
  /** キャンセル・Esc で閉じたとき。操作は実行しない。 */
  onClose: () => void;
};

/**
 * 操作の確認ダイアログ（docs/DESIGN.md §8.4）。`dialog` 要素のモーダル表示を使い、フォーカスの移動・背面への移動の防止・
 * 閉じたときに元の操作へ戻す処理はブラウザーに任せる。最初のフォーカスはキャンセルに置き、誤って確定しないようにする。
 */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel = "キャンセル", tone = "danger", onConfirm, onClose }: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      // Esc では、ダイアログが閉じてから close が届くまでに、元の操作をもう一度実行できる。close だけで状態を戻すと、
      // その操作では open が変わらず開き直せないため、閉じる前に届く cancel で戻す。
      onCancel={() => { if (open) onClose(); }}
      // cancel が届かずに閉じた場合だけ状態を戻す。開き直した後に遅れて届いた close では閉じない。
      onClose={(event) => { if (open && !event.currentTarget.open) onClose(); }}
    >
      <h2 id={`${id}-title`} className={styles.title}>{title}</h2>
      <div id={`${id}-body`} className={styles.body}>{children}</div>
      <div className={styles.actions}>
        <Button type="button" variant="secondary" wide onClick={onClose}>{cancelLabel}</Button>
        <Button type="button" variant={tone === "danger" ? "danger" : "primary"} wide onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </dialog>
  );
}
