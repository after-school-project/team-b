import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";
import styles from "./Button.module.css";

/**
 * ボタンの種類（docs/DESIGN.md §8.1）。
 * - primary：主要。同じ操作グループで1つに絞る。
 * - secondary：副次。キャンセル・戻る・ページ送りなど。
 * - danger：危険。削除・停止などの確定。
 * - text：文字。下線付きのリンク色の補助操作（条件をクリアなど）。
 * - quiet / dangerQuiet：控えめ。枠と背景のない補助操作。dangerQuiet は確認ダイアログを開く危険な操作に使う。
 */
export type ButtonVariant = "primary" | "secondary" | "danger" | "text" | "quiet" | "dangerQuiet";

export type ButtonStyleOptions = {
  /** 既定は primary。 */
  variant?: ButtonVariant;
  /** 横の余白を広く取る（主にフォームの確定操作）。 */
  wide?: boolean;
  /** ピル型（高さ52px・角丸999px・15px）。ページの見出しの主要操作とログインに使う。 */
  pill?: boolean;
  /** 小さいサイズ（見た目の高さ36px・13px）。一覧の行・回答の中の操作に使う。押せる範囲は高さ44pxを保つ。 */
  compact?: boolean;
  /** 配置など、ページ固有の指定を追加する。ボタンの見た目は上書きしない。 */
  className?: string;
};

/** リンク（`<Link>`・`<a>`）などを、ボタンと同じ見た目にするクラス名を返す。 */
export function buttonClassName({
  variant = "primary",
  wide = false,
  pill = false,
  compact = false,
  className,
}: ButtonStyleOptions = {}) {
  return cx(styles.button, styles[variant], wide && styles.wide, pill && styles.pill, compact && styles.compact, className);
}

export type ButtonProps = ComponentPropsWithRef<"button"> & ButtonStyleOptions & {
  /**
   * 送信中。操作できない状態にして二重送信を防ぎ、送信中の見た目にする。
   * 「保存中…」などの文言は呼び出し側で children に指定する。
   * フォーカスを保つため pending の代わりに `aria-disabled` を付ける場合、クリックや Enter・Space の操作は止まらない。
   * 呼び出し側のハンドラーで、処理中の操作を受け付けないようにする。
   */
  pending?: boolean;
};

/**
 * 共通のボタン。`type` は既定値を補わないため、フォーム内では呼び出し側で必ず指定する。
 * アクセシブルな名前や `aria-*` 属性は、そのまま `<button>` に渡す。
 */
export function Button({ variant, wide, pill, compact, className, pending = false, disabled, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={buttonClassName({ variant, wide, pill, compact, className })}
      disabled={disabled || pending}
      data-pending={pending ? "" : undefined}
    />
  );
}
