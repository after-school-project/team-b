import type { InputHTMLAttributes } from "react";
import { Button, Field, FieldError, FieldHint, FieldLabel, TextInput } from "@/components/ui";
import type { AlumniFieldErrors, AlumniFilterName, AlumniFilterValues } from "./field-errors";
import styles from "./page.module.css";

type AlumniFieldProps = {
  id: string;
  name: AlumniFilterName;
  label: string;
  value: string | undefined;
  error: string | undefined;
  /** 欄の下に表示する補足。 */
  help?: string;
  /** 複数の欄で共有する補足のID。 */
  sharedHelpId?: string;
  input?: InputHTMLAttributes<HTMLInputElement>;
};

/** 入力欄。補足とエラーを欄の近くに表示し、`aria-describedby` で関連付ける（docs/DESIGN.md §8.2）。 */
function AlumniField({ id, name, label, value, error, help, sharedHelpId, input }: AlumniFieldProps) {
  const helpId = help ? `${id}-help` : sharedHelpId;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <TextInput
        {...input}
        id={id}
        name={name}
        defaultValue={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={[errorId, helpId].filter(Boolean).join(" ") || undefined}
      />
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      {help ? <FieldHint id={helpId}>{help}</FieldHint> : null}
    </Field>
  );
}

const yearInput = { inputMode: "numeric", pattern: "[0-9]{4}", maxLength: 4 } as const;

/**
 * 卒業生検索の条件（GE-04）。通常の GET 送信で検索し、JavaScript がなくても使える。
 * 修正が必要な欄があれば、欄ごとのエラーとフォーム上部の件数で案内し、入力した内容を保つ。
 */
export function AlumniSearchForm({ values, errors }: { values: AlumniFilterValues; errors: AlumniFieldErrors }) {
  const errorCount = Object.keys(errors).length;
  return (
    <>
      <form className={styles.filters} action="/alumni" method="get" role="search" aria-label="卒業生の検索条件">
        {errorCount > 0 ? (
          <p className={styles.formError} role="alert">検索条件を確認してください。（{errorCount}件）</p>
        ) : null}
        {/* キーワードと学科に maxLength は付けない。UTF-16単位で切り詰められ、サーバーのコードポイントの検証（API設計書 §3）と合わない。 */}
        <AlumniField id="alumni-q" name="q" label="キーワード" value={values.q} error={errors.q}
          help="公開表示名・学科と、公開されている自己紹介・職種・関心分野から探します。" />
        <AlumniField id="alumni-department" name="department" label="学科" value={values.department} error={errors.department} />
        <div className={styles.years}>
          <AlumniField id="alumni-entry" name="entryYear" label="入学年度" value={values.entryYear} error={errors.entryYear}
            sharedHelpId="alumni-year-help" input={yearInput} />
          <AlumniField id="alumni-graduation" name="graduationYear" label="卒業年度" value={values.graduationYear}
            error={errors.graduationYear} sharedHelpId="alumni-year-help" input={yearInput} />
        </div>
        <FieldHint id="alumni-year-help">年度は4桁の数字（例：2026）で入力します。</FieldHint>
        <div className={styles.actions}>
          <Button type="submit" wide>検索する</Button>
          <Button type="submit" variant="text" form="alumni-clear">条件をクリア</Button>
        </div>
      </form>
      {/* 条件のクリアは項目のない別のフォームで送信する。検索前（同じURL）でもページを読み直し、未送信の入力も消す。 */}
      <form id="alumni-clear" action="/alumni" method="get" hidden />
    </>
  );
}
