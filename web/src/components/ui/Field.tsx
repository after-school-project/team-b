import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import styles from "./Field.module.css";

/*
 * 入力項目の部品（docs/DESIGN.md §8.2）。
 * 要素の構造・id・aria 属性は呼び出し側で指定し、部品は見た目だけを受け持つ。
 * 例：
 *   <Field>
 *     <FieldLabel htmlFor="title" required>タイトル</FieldLabel>
 *     <TextInput id="title" aria-describedby="title-help" aria-invalid={Boolean(error)} />
 *     <FieldHint id="title-help">100文字以内</FieldHint>
 *     {error ? <FieldError id="title-error">{error}</FieldError> : null}
 *   </Field>
 */

export type FieldProps = ComponentPropsWithRef<"div"> & {
  /** ラベル・入力欄・補足説明の間隔を広く取る。 */
  relaxed?: boolean;
};

/** ラベル・入力欄・補足説明・エラーをまとめる枠。 */
export function Field({ relaxed = false, className, ...props }: FieldProps) {
  return <div {...props} className={cx(styles.field, relaxed && styles.relaxed, className)} />;
}

/** `<fieldset>` に付ける場合など、Field と同じ並びにするクラス名を返す。 */
export function fieldClassName({ relaxed = false, className }: { relaxed?: boolean; className?: string } = {}) {
  return cx(styles.field, relaxed && styles.relaxed, className);
}

type LabelOptions = {
  /** 文字を小さくし、見出しの色にする。絞り込みや投稿フォームなど、項目名を控えめに示す画面で使う。 */
  compact?: boolean;
};

type MarkerProps = {
  /** 「必須」を表示する。文字列を渡すと、その文言で表示する。 */
  required?: boolean | string;
  /** 「任意」を表示する。 */
  optional?: boolean;
};

function marker({ required, optional }: MarkerProps): ReactNode {
  if (required) return <span className={cx(styles.marker, styles.required)}>{required === true ? "必須" : required}</span>;
  if (optional) return <span className={cx(styles.marker, styles.optional)}>任意</span>;
  return null;
}

export type FieldLabelProps = ComponentPropsWithRef<"label"> & LabelOptions & MarkerProps;

/** 入力欄のラベル。「必須」「任意」はラベルの末尾に表示し、アクセシブルな名前にも含める。 */
export function FieldLabel({ compact = false, required, optional, className, children, ...props }: FieldLabelProps) {
  return (
    <label {...props} className={cx(styles.label, compact && styles.compact, className)}>
      {children}{marker({ required, optional })}
    </label>
  );
}

export type FieldLegendProps = ComponentPropsWithRef<"legend"> & LabelOptions & MarkerProps;

/** `<fieldset>` の見出し。FieldLabel と同じ見た目にする。 */
export function FieldLegend({ compact = false, required, optional, className, children, ...props }: FieldLegendProps) {
  return (
    <legend {...props} className={cx(styles.label, compact && styles.compact, className)}>
      {children}{marker({ required, optional })}
    </legend>
  );
}

export type FieldMessageProps = ComponentPropsWithRef<"p"> & {
  /**
   * 文字サイズをブラウザーの文字サイズの設定に追従させる（rem で指定）。既定は 14px で固定する。
   * 置き換え前に rem で指定していた画面（通報フォームなど）で使う。どちらにそろえるかはデザイン改修のフェーズ2で決める。
   */
  scalable?: boolean;
};

/** 入力欄の補足説明。入力欄の `aria-describedby` から id で参照する。 */
export function FieldHint({ scalable = false, className, ...props }: FieldMessageProps) {
  return <p {...props} className={cx(styles.hint, scalable && styles.scalable, className)} />;
}

/** 項目のエラー。入力欄の `aria-describedby` から id で参照し、入力欄には `aria-invalid` を付ける。 */
export function FieldError({ scalable = false, className, ...props }: FieldMessageProps) {
  return <p {...props} className={cx(styles.error, scalable && styles.scalable, className)} />;
}

export type ControlOptions = {
  /**
   * 読み取り専用（readOnly）の間は薄い背景色、操作できない（disabled）間は灰色の背景にする。
   * 既定では背景色を変えない。置き換え前に背景色を変えていた画面（ログイン、お知らせ・イベントの投稿フォーム）で使う。
   * ほかの画面にそろえるかはデザイン改修のフェーズ2で決める。
   */
  markLocked?: boolean;
};

/** 入力欄・複数行入力・選択肢に共通のクラス名を返す。 */
export function controlClassName(className?: string, { markLocked = false }: ControlOptions = {}) {
  return cx(styles.control, markLocked && styles.markLocked, className);
}

/** 1行の入力欄。 */
export function TextInput({ markLocked, className, ...props }: ComponentPropsWithRef<"input"> & ControlOptions) {
  return <input {...props} className={controlClassName(className, { markLocked })} />;
}

/** 複数行の入力欄。高さはページ側で `className` から指定できる。 */
export function TextArea({ markLocked, className, ...props }: ComponentPropsWithRef<"textarea"> & ControlOptions) {
  return <textarea {...props} className={controlClassName(className, { markLocked })} />;
}

/** 選択肢。 */
export function Select({ markLocked, className, ...props }: ComponentPropsWithRef<"select"> & ControlOptions) {
  return <select {...props} className={controlClassName(className, { markLocked })} />;
}
