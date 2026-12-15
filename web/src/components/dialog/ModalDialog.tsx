"use client";

import { forwardRef, useEffect, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type ReactNode, type RefObject } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./ModalDialog.module.css";

export type ModalDialogProps = {
  open: boolean;
  /** 閉じたとき（Esc・「キャンセル」・確定の後）。 */
  onClose: () => void;
  /**
   * 閉じた後にフォーカスを移す先。「その他の操作」（…）から開いたときは `MenuButton` の `onSelect` に渡された関数
   * （「…」へ戻す）を渡す。削除で「…」がなくなったときは、削除済みの表示などへ移す関数を渡す。
   */
  returnFocus?: () => void;
  labelledBy: string;
  describedBy?: string;
  /** 開いたときにフォーカスを移す要素。省くと最初の入力欄・ボタン。 */
  initialFocus?: RefObject<HTMLElement | null>;
  /** 送信中。Esc で閉じない。 */
  busy?: boolean;
  children: ReactNode;
};

/**
 * 「その他の操作」（…）などから開くダイアログ（docs/DESIGN.md §8.4・§9.4・§9.20）。最終確認・理由の入力・通報で同じ枠を使う。
 * - `dialog` 要素のモーダル表示を使い、背面へフォーカスが移らないようにする。
 * - 開いている間だけ中身を描画する（閉じている間に、本文の冒頭などが画面の本文と重なって読み上げ・検索されないように）。
 * - Esc・「キャンセル」で閉じても確定しない。閉じたら `returnFocus` でフォーカスを戻す。
 */
export function ModalDialog({ open, onClose, returnFocus, labelledBy, describedBy, initialFocus, busy = false, children }: ModalDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const focusAfterCancel = useRef<(() => void) | undefined>(undefined);

  useEffect(() => () => {
    // 通報の種別ごとに作り直す画面では、閉じるとダイアログごと取り除かれる。
    const restoreFocus = focusAfterCancel.current;
    focusAfterCancel.current = undefined;
    restoreFocus?.();
  }, []);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      (initialFocus?.current ?? element.querySelector<HTMLElement>("select, textarea, input, button"))?.focus();
    }
    if (!open && element.open) {
      const restoreFocus = focusAfterCancel.current;
      focusAfterCancel.current = undefined;
      element.close();
      restoreFocus?.();
    }
  }, [open, initialFocus]);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(event) => {
        // Esc でフォーカスが戻る前に、React 側を閉じた状態にする。
        event.preventDefault();
        if (busy || !open) return;
        focusAfterCancel.current = returnFocus;
        onClose();
      }}
      onClose={(event) => {
        // 開き直した後に遅れて届いた close は扱わない。
        if (!open || event.currentTarget.open) return;
        onClose();
        returnFocus?.();
      }}
    >
      {open ? <div className={styles.body}>{children}</div> : null}
    </dialog>
  );
}

/** ダイアログを閉じる（中のボタンから呼ぶ）。 */
export function closeDialog(element: Element | null) {
  element?.closest("dialog")?.close();
}

/** ダイアログの見出し（`<h2>`）。段階を切り替えるダイアログでは、`tabIndex={-1}` を付けてフォーカスを移す。 */
export const DialogTitle = forwardRef<HTMLHeadingElement, ComponentPropsWithoutRef<"h2">>(function DialogTitle(
  { className, ...props }, ref,
) {
  return <h2 ref={ref} {...props} className={cx(styles.title, className)} />;
});

/** 操作の対象（質問のタイトル、本文の冒頭など）。補助背景の面で示す。 */
export function DialogSubject({ className, ...props }: ComponentPropsWithoutRef<"p">) {
  return <p {...props} className={cx(styles.subject, className)} />;
}

/** 目的・操作の結果の説明。 */
export function DialogText({ className, ...props }: ComponentPropsWithoutRef<"p">) {
  return <p {...props} className={cx(styles.text, className)} />;
}

/** 受付の結果を確認できないときなど、ダイアログの中のエラーの案内。 */
export function DialogError({ className, ...props }: ComponentPropsWithoutRef<"p">) {
  return <p role="alert" {...props} className={cx(styles.error, className)} />;
}

/** 「キャンセル」と確定の操作。右にそろえる。 */
export function DialogActions({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cx(styles.actions, className)} />;
}

/** ダイアログの中のフォーム。並びと間隔はダイアログの本体と同じにする。 */
export function DialogForm({ className, ...props }: ComponentPropsWithoutRef<"form">) {
  return <form {...props} className={cx(styles.form, className)} />;
}
