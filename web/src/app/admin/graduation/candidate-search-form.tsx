"use client";

import { useRouter } from "next/navigation";
import type { FormEvent, InputHTMLAttributes } from "react";
import listStyles from "@/app/notices/notices.module.css";
import { requestResultsFocus } from "@/app/results-focus";
import { SearchIcon } from "@/components/icons/Icons";
import { Button, Field, FieldError, FieldHint, FieldLabel, TextInput } from "@/components/ui";
import { ClearFilters } from "../clear-filters";
import manageStyles from "../manage.module.css";
// candidate-filters.ts はサーバー専用の検証（@/admin/graduation）を読み込むため、型だけを使う。
import type { CandidateFilterErrors, CandidateFilterName, CandidateFilterValues } from "./candidate-filters";
import { candidateErrorId, graduationPath } from "./graduation-path";

/**
 * 候補の検索条件（AD-13。docs/DESIGN.md §9.17）。修正が必要な欄があれば、欄ごとのエラーと上のまとめで案内し、入力を保つ。
 * JavaScript がなくても通常の GET 送信で使える。JavaScript があるときは、同じ値の URL へ画面内で移り、
 * 結果の見出し（修正が必要な欄があるときは件数の案内）へフォーカスを移す。
 */
export function CandidateSearchForm({ mode, values, errors }: {
  mode: "graduate" | "correction"; values: CandidateFilterValues; errors: CandidateFilterErrors;
}) {
  const router = useRouter();
  const errorCount = Object.keys(errors).length;

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entries = [...new FormData(event.currentTarget)].map(([name, value]) => [name, String(value).trim()]);
    const href = graduationPath(mode, { ...Object.fromEntries(entries), mode: undefined });
    requestResultsFocus(href);
    router.push(href);
  }

  const field = (name: CandidateFilterName, label: string, help?: string, input?: InputHTMLAttributes<HTMLInputElement>) => {
    const id = `candidate-${name}`;
    const error = errors[name];
    const control = (
      <TextInput
        {...input}
        id={id}
        name={name}
        defaultValue={values[name]}
        aria-invalid={error ? true : undefined}
        aria-describedby={[error ? `${id}-error` : "", help ? `${id}-help` : ""].filter(Boolean).join(" ") || undefined}
      />
    );
    return (
      <Field>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {name === "q" ? (
          <div className={listStyles.searchRow}>
            <div className={listStyles.keyword}><SearchIcon className={listStyles.keywordIcon} size={20} />{control}</div>
          </div>
        ) : control}
        {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
        {help ? <FieldHint id={`${id}-help`}>{help}</FieldHint> : null}
      </Field>
    );
  };
  return (
    <form className={listStyles.search} action="/admin/graduation" method="get" role="search" aria-label="対象の検索条件"
      noValidate onSubmit={navigate}>
      {errorCount > 0 ? (
        <p id={candidateErrorId} className={manageStyles.formError} role="alert" tabIndex={-1}>検索条件を確認してください。（{errorCount}件）</p>
      ) : null}
      {mode === "graduate" ? null : <input type="hidden" name="mode" value={mode} />}
      {/* キーワードと学科に maxLength は付けない。UTF-16単位で切り詰められ、サーバーのコードポイントの検証と合わない。 */}
      {field("q", "キーワード", "公開表示名とユーザーIDから探します。非表示のプロフィールはユーザーIDで探せます。",
        { type: "search", className: listStyles.keywordInput })}
      <div className={manageStyles.searchFields}>
        {field("department", "学科")}
        {field("graduationYear", "卒業年度", "4桁の数字（例：2026）", { inputMode: "numeric", maxLength: 4 })}
      </div>
      <div className={manageStyles.searchActions}>
        <Button type="submit">検索する</Button>
        {Object.values(values).some(Boolean) ? <ClearFilters href={graduationPath(mode)} /> : null}
      </div>
    </form>
  );
}
