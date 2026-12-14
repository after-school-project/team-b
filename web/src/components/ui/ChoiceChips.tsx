import type { ReactNode } from "react";
import { FieldLegend } from "./Field";
import { cx } from "./cx";
import styles from "./ChoiceChips.module.css";

export type ChoiceChipOption = { value: string; label: ReactNode };

export type ChoiceChipsProps = {
  /** ラジオボタンの name。送る値と送信方法は、置き換える前の選択欄と同じにする。 */
  name: string;
  /** 選択肢のまとまりの見出し（`<legend>`）。 */
  legend: ReactNode;
  options: readonly ChoiceChipOption[];
  /** 最初に選ぶ値（フォームの既定値。通常の GET 送信の絞り込みで使う）。 */
  defaultValue?: string;
  /** 選んでいる値（状態を持つフォームで使う）。指定した場合は onChange も指定する。 */
  value?: string;
  /** 選んだ値に合わせて画面を変えるとき（入力欄の出し分けなど）。 */
  onChange?: (value: string) => void;
  disabled?: boolean;
  /** 見出しを小さくする（FieldLegend の compact）。 */
  compactLegend?: boolean;
  /** 見出しの末尾に「必須」の札を出す（FieldLegend の required）。入力フォームで選ぶ項目に使う。 */
  required?: boolean;
  /** 見出しのあとに続ける要素（誤りの案内など）を読み上げで関連づける ID。 */
  "aria-describedby"?: string;
  className?: string;
};

/**
 * ピル型の選択肢（docs/DESIGN.md §8.2）。選択肢の少ない絞り込み（カテゴリー・解決状態など）に使う。
 * 中身はラジオボタンのため、JavaScript がなくても通常のフォーム送信で同じ値を送れる。
 * 選択中はネイビーの面に白文字とチェックの印で示し、色だけに頼らない。
 */
export function ChoiceChips({
  name, legend, options, defaultValue, value, onChange, disabled, compactLegend = false, required, className,
  "aria-describedby": describedBy,
}: ChoiceChipsProps) {
  return (
    <fieldset className={cx(styles.chips, className)} disabled={disabled} aria-describedby={describedBy}>
      <FieldLegend compact={compactLegend} required={required} className={styles.legend}>{legend}</FieldLegend>
      <div className={styles.chipList}>
        {options.map((option) => (
          <label key={option.value} className={styles.chip}>
            <input
              className={styles.chipInput}
              type="radio"
              name={name}
              value={option.value}
              {...(value === undefined
                ? { defaultChecked: option.value === defaultValue }
                : { checked: option.value === value })}
              onChange={onChange ? () => onChange(option.value) : undefined}
            />
            <span className={styles.chipLabel}>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
