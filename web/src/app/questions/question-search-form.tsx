"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { SearchIcon } from "@/components/icons/Icons";
import { Button, ChoiceChips, Field, FieldError, FieldHint, FieldLabel, FilterDisclosure, TextInput } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import type { Category } from "@/qa/questions";
import { resolutionLabels } from "./labels";
// question-filters.ts はサーバー専用の検証（@/qa/questions）を読み込むため、型だけを使う。
import type { QuestionFilterValues } from "./question-filters";
import { requestResultsFocus } from "@/app/results-focus";
import styles from "./page.module.css";

/** カテゴリー・解決状態で絞り込んでいるか（絞り込みの折りたたみを開いておくか）。キーワードは含めない。 */
function hasQuestionNarrowing(values: QuestionFilterValues): boolean {
  return Boolean(values.category?.trim() || (values.resolution?.trim() && values.resolution !== "all"));
}

/**
 * 検索条件の枠が、固定する位置（CSS の top）から表示領域の下端までに収まるか。広い画面で左の列に固定するかを決める。
 * 絞り込みの開閉・エラーの表示・ウィンドウの大きさの変更のたびに測り直す。最初の描画では収まるものとして扱う。
 */
function useFitsInViewport(ref: RefObject<HTMLElement | null>) {
  const [fits, setFits] = useState(true);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const top = Number.parseFloat(getComputedStyle(element).top) || 0;
      setFits(top + element.offsetHeight <= window.innerHeight);
    };
    // ResizeObserver は監視を始めたときにも1回呼ぶため、最初の測定もここで行う。
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref]);
  return fits;
}

type QuestionSearchFormProps = {
  categories: Category[];
  values: QuestionFilterValues;
  /** キーワードの修正が必要な場合の案内。 */
  keywordError: string | undefined;
};

/**
 * Q&A一覧の条件（QA-01。docs/DESIGN.md §9.3）。キーワードの欄と、カテゴリー・解決状態の絞り込み（折りたたみ・ピル型の選択肢）。
 * 送る値は置き換える前の選択欄と同じ GET の値（q・category・resolution）。JavaScript がなくても通常の GET 送信で使える。
 * JavaScript があるときは、同じ値の URL へ画面内で移り、結果の見出しへフォーカスを移す。
 * キーワードの修正が必要な場合は、欄の近くとフォーム上部で案内し、入力した内容を保つ。
 */
export function QuestionSearchForm({ categories, values, keywordError }: QuestionSearchFormProps) {
  const router = useRouter();
  const searchForm = useRef<HTMLFormElement>(null);
  const fits = useFitsInViewport(searchForm);
  const resolution = values.resolution?.trim() ? values.resolution : "all";
  const categoryName = categories.find(({ code }) => code === values.category)?.name;
  const summary = `${categoryName ?? "すべてのカテゴリー"}・${
    resolution === "open" || resolution === "resolved" ? resolutionLabels[resolution] : "すべての状態"}`;

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // 通常の GET 送信と同じ形（空欄も含めて欄の順）で URL を作る。
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.append(name, String(value));
    const href = query.size ? `/questions?${query}` : "/questions";
    requestResultsFocus(href);
    router.push(href);
  }

  return (
    <>
      <form ref={searchForm} className={cx(styles.search, fits && styles.sticky)} action="/questions" method="get" role="search" aria-label="質問の検索条件"
        onSubmit={navigate}>
        {keywordError ? <p className={styles.formError} role="alert">検索条件を確認してください。（1件）</p> : null}
        <Field>
          <FieldLabel htmlFor="question-q">キーワード</FieldLabel>
          <div className={styles.keyword}>
            <SearchIcon className={styles.keywordIcon} size={20} />
            {/* maxLength は付けない。UTF-16単位で切り詰められ、サーバーのコードポイントの検証（API設計書 §3）と合わない。 */}
            <TextInput
              id="question-q"
              name="q"
              className={styles.keywordInput}
              defaultValue={values.q}
              aria-invalid={keywordError ? true : undefined}
              aria-describedby={keywordError ? "question-q-error question-q-help" : "question-q-help"}
            />
          </div>
          {keywordError ? <FieldError id="question-q-error">{keywordError}</FieldError> : null}
          <FieldHint id="question-q-help">質問のタイトルと本文から探します。</FieldHint>
        </Field>
        <FilterDisclosure summary={summary} applied={hasQuestionNarrowing(values)} className={styles.filters}>
          <ChoiceChips name="category" legend="カテゴリー" defaultValue={values.category ?? ""}
            options={[{ value: "", label: "すべて" }, ...categories.map(({ code, name }) => ({ value: code, label: name }))]} />
          <ChoiceChips name="resolution" legend="解決状態" defaultValue={resolution}
            options={[
              { value: "all", label: "すべて" },
              { value: "open", label: resolutionLabels.open },
              { value: "resolved", label: resolutionLabels.resolved },
            ]} />
        </FilterDisclosure>
        <div className={styles.searchActions}>
          <Button type="submit" wide>検索する</Button>
          <Button type="submit" variant="text" form="question-clear">条件をクリア</Button>
        </div>
      </form>
      {/* 条件のクリアは項目のない別のフォームで送信する。検索前（同じURL）でもページを読み直し、未送信の入力も消す。 */}
      <form id="question-clear" action="/questions" method="get" hidden onSubmit={(event) => {
        event.preventDefault();
        // 条件のない一覧を表示中（同じURL）でも、未送信の入力を消す。条件があるときは URL が変わり、フォームが作り直される。
        searchForm.current?.reset();
        requestResultsFocus("/questions");
        router.push("/questions");
      }} />
    </>
  );
}
