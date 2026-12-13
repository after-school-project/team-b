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
  /** 文字を小さくする。絞り込みや投稿フォームなど、項目名を控えめに示す画面で使う。 */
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

/** 入力欄のラベル。「必須」「任意」はラベルの末尾に札で表示し、アクセシブルな名前にも含める。 */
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

export type FieldMessageProps = ComponentPropsWithRef<"p">;

/** 入力欄の補足説明。入力欄の `aria-describedby` から id で参照する。 */
export function FieldHint({ className, ...props }: FieldMessageProps) {
  return <p {...props} className={cx(styles.hint, className)} />;
}

/**
 * 項目のエラー。入力欄の `aria-describedby` から id で参照し、入力欄には `aria-invalid` を付ける。
 * 色だけに頼らないよう「!」の印を CSS で添える（印は読み上げず、文字の内容も変えない）。
 */
export function FieldError({ className, ...props }: FieldMessageProps) {
  return <p {...props} className={cx(styles.error, className)} />;
}

/**
 * 入力欄・複数行入力・選択肢に共通のクラス名を返す。
 * 読み取り専用（readOnly）・操作できない（disabled）間は、背景を灰色にして変更できないことを示す。
 */
export function controlClassName(className?: string) {
  return cx(styles.control, className);
}

/** 1行の入力欄。 */
export function TextInput({ className, ...props }: ComponentPropsWithRef<"input">) {
  return <input {...props} className={controlClassName(className)} />;
}

/** 複数行の入力欄。高さはページ側で `className` から指定できる。 */
export function TextArea({ className, ...props }: ComponentPropsWithRef<"textarea">) {
  return <textarea {...props} className={controlClassName(className)} />;
}

/** 選択肢。 */
export function Select({ className, ...props }: ComponentPropsWithRef<"select">) {
  return <select {...props} className={controlClassName(className)} />;
}
