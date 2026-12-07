import { Button, Field, FieldError, FieldHint, FieldLabel, Select, TextInput } from "@/components/ui";
import type { Category } from "@/qa/questions";
import { resolutionLabels } from "./labels";
import type { QuestionFilterValues } from "./question-filters";
import styles from "./page.module.css";

type QuestionSearchFormProps = {
  categories: Category[];
  values: QuestionFilterValues;
  /** キーワードの修正が必要な場合の案内。 */
  keywordError: string | undefined;
};

/**
 * Q&A一覧の条件（QA-01）。通常の GET 送信で検索し、JavaScript がなくても使える。
 * キーワードの修正が必要な場合は、欄の近くとフォーム上部で案内し、入力した内容を保つ。
 */
export function QuestionSearchForm({ categories, values, keywordError }: QuestionSearchFormProps) {
  return (
    <>
      <form className={styles.filters} action="/questions" method="get" role="search" aria-label="質問の検索条件">
        {keywordError ? <p className={styles.formError} role="alert">検索条件を確認してください。（1件）</p> : null}
        <Field>
          <FieldLabel htmlFor="question-q">キーワード</FieldLabel>
          {/* maxLength は付けない。UTF-16単位で切り詰められ、サーバーのコードポイントの検証（API設計書 §3）と合わない。 */}
          <TextInput
            id="question-q"
            name="q"
            defaultValue={values.q}
            aria-invalid={keywordError ? true : undefined}
            aria-describedby={keywordError ? "question-q-error question-q-help" : "question-q-help"}
          />
          {keywordError ? <FieldError id="question-q-error">{keywordError}</FieldError> : null}
          <FieldHint id="question-q-help">質問のタイトルと本文から探します。</FieldHint>
        </Field>
        <div className={styles.selects}>
          <Field>
            <FieldLabel htmlFor="question-category">カテゴリー</FieldLabel>
            <Select id="question-category" name="category" defaultValue={values.category}>
              <option value="">すべて</option>
              {categories.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="question-resolution">解決状態</FieldLabel>
            <Select id="question-resolution" name="resolution" defaultValue={values.resolution || "all"}>
              <option value="all">すべて</option>
              <option value="open">{resolutionLabels.open}</option>
              <option value="resolved">{resolutionLabels.resolved}</option>
            </Select>
          </Field>
        </div>
        <div className={styles.actions}>
          <Button type="submit" wide>検索する</Button>
          <Button type="submit" variant="text" form="question-clear">条件をクリア</Button>
        </div>
      </form>
      {/* 条件のクリアは項目のない別のフォームで送信する。検索前（同じURL）でもページを読み直し、未送信の入力も消す。 */}
      <form id="question-clear" action="/questions" method="get" hidden />
    </>
  );
}
