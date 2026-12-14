"use client";

import { useRouter } from "next/navigation";
import { useRef, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { requestResultsFocus } from "@/app/results-focus";
import { SearchIcon } from "@/components/icons/Icons";
import { Button, Field, FieldError, FieldHint, FieldLabel, FilterDisclosure, TextInput } from "@/components/ui";
// field-errors.ts はサーバー専用の検証（@/profile/public-profile）を読み込むため、型だけを使う。
import type { AlumniFieldErrors, AlumniFilterName, AlumniFilterValues } from "./field-errors";
import styles from "./page.module.css";

/** 修正が必要な欄の件数の案内の ID。検索の後のフォーカス先。 */
export const alumniFormErrorId = "alumni-form-error";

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
  /** 入力欄を包む要素（キーワードの虫眼鏡など）。 */
  wrap?: (input: ReactNode) => ReactNode;
};

/** 入力欄。補足とエラーを欄の近くに表示し、`aria-describedby` で関連付ける（docs/DESIGN.md §8.2）。 */
function AlumniField({ id, name, label, value, error, help, sharedHelpId, input, wrap = (node) => node }: AlumniFieldProps) {
  const helpId = help ? `${id}-help` : sharedHelpId;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {wrap(
        <TextInput
          {...input}
          id={id}
          name={name}
          defaultValue={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={[errorId, helpId].filter(Boolean).join(" ") || undefined}
        />,
      )}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      {help ? <FieldHint id={helpId}>{help}</FieldHint> : null}
    </Field>
  );
}

const yearInput = { inputMode: "numeric", maxLength: 4 } as const;

/** 折りたたみの見出しに出す、現在の絞り込み。例：「IT学科・2026年度卒業」「すべての学科・すべての年度」。 */
function filterSummary({ department, entryYear, graduationYear }: AlumniFilterValues) {
  const parts = [
    department?.trim() || "すべての学科",
    entryYear?.trim() ? `${entryYear.trim()}年度入学` : null,
    graduationYear?.trim() ? `${graduationYear.trim()}年度卒業` : null,
  ].filter(Boolean);
  return parts.length === 1 ? `${parts[0]}・すべての年度` : parts.join("・");
}

/**
 * 卒業生検索の条件（GE-04。docs/DESIGN.md §9.8）。キーワードの欄と、学科・入学年度・卒業年度の絞り込み（折りたたみ）。
 * 送る値は今までと同じ GET の値（q・department・entryYear・graduationYear）。JavaScript がなくても通常の GET 送信で使える。
 * JavaScript があるときは、同じ値の URL へ画面内で移り、結果の見出し（修正が必要な欄があるときは件数の案内）へフォーカスを移す。
 * 修正が必要な欄があれば、欄ごとのエラーとフォーム上部の件数で案内し、入力した内容を保つ。絞り込みの欄の誤りは、折りたたみを開いて示す。
 */
export function AlumniSearchForm({ values, errors }: { values: AlumniFilterValues; errors: AlumniFieldErrors }) {
  const router = useRouter();
  const searchForm = useRef<HTMLFormElement>(null);
  const errorCount = Object.keys(errors).length;
  const narrowed = Boolean(values.department?.trim() || values.entryYear?.trim() || values.graduationYear?.trim()
    || errors.department || errors.entryYear || errors.graduationYear);

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // 通常の GET 送信と同じ形（空欄も含めて欄の順）で URL を作る。
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.append(name, String(value));
    const href = query.size ? `/alumni?${query}` : "/alumni";
    requestResultsFocus(href);
    router.push(href);
  }

  return (
    <>
      {/* 閉じた絞り込みの欄もサーバーで検証し、入力を保って欄ごとのエラーを表示する。 */}
      <form ref={searchForm} className={styles.search} action="/alumni" method="get" role="search" aria-label="卒業生の検索条件"
        noValidate onSubmit={navigate}>
        {errorCount > 0 ? (
          <p id={alumniFormErrorId} className={styles.formError} role="alert" tabIndex={-1}>
            検索条件を確認してください。（{errorCount}件）
          </p>
        ) : null}
        {/* キーワードと学科に maxLength は付けない。UTF-16単位で切り詰められ、サーバーのコードポイントの検証（API設計書 §3）と合わない。 */}
        <AlumniField id="alumni-q" name="q" label="キーワード" value={values.q} error={errors.q}
          help="公開表示名・学科と、公開されている自己紹介・職種・関心分野から探します。"
          input={{ className: styles.keywordInput }}
          wrap={(input) => (
            <div className={styles.keyword}>
              <SearchIcon className={styles.keywordIcon} size={20} />
              {input}
            </div>
          )} />
        <FilterDisclosure summary={filterSummary(values)} applied={narrowed} className={styles.filters}>
          <div className={styles.filterFields}>
            <AlumniField id="alumni-department" name="department" label="学科" value={values.department} error={errors.department} />
            <div className={styles.years}>
              <AlumniField id="alumni-entry" name="entryYear" label="入学年度" value={values.entryYear} error={errors.entryYear}
                sharedHelpId="alumni-year-help" input={yearInput} />
              <AlumniField id="alumni-graduation" name="graduationYear" label="卒業年度" value={values.graduationYear}
                error={errors.graduationYear} sharedHelpId="alumni-year-help" input={yearInput} />
            </div>
            <FieldHint id="alumni-year-help">年度は4桁の数字（例：2026）で入力します。</FieldHint>
          </div>
        </FilterDisclosure>
        <div className={styles.actions}>
          <Button type="submit" wide>検索する</Button>
          <Button type="submit" variant="text" form="alumni-clear">条件をクリア</Button>
        </div>
      </form>
      {/* 条件のクリアは項目のない別のフォームで送信する。検索前（同じURL）でもページを読み直し、未送信の入力も消す。 */}
      <form id="alumni-clear" action="/alumni" method="get" hidden onSubmit={(event) => {
        event.preventDefault();
        // 条件のない一覧を表示中（同じURL）でも、未送信の入力を消す。条件があるときは URL が変わり、フォームが作り直される。
        searchForm.current?.reset();
        requestResultsFocus("/alumni");
        router.push("/alumni");
      }} />
    </>
  );
}
