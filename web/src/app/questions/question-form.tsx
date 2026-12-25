"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { useFocusedFieldError } from "@/app/focused-field-error";
import { useEarlyText } from "@/components/account/use-early-input";
import {
  Button, buttonClassName, Field, FieldError, FieldHint, FieldLabel, Select, TextArea, TextInput, VisuallyHidden,
} from "@/components/ui";
import type { Category } from "@/qa/questions";
import styles from "./question-form.module.css";

type Values = { title: string; categoryCode: string; bodyMarkdown: string };
type Edit = { id: string; version: number; values: Values };
type FieldErrors = Partial<Record<keyof Values, string>>;
type SaveResponse = {
  data?: { resource?: { type: string; id: string } };
  error?: { code: string; fields?: { path: string; message: string }[] };
};

/** 欄の ID。誤りがあるときは、この順で最初の誤りの欄へフォーカスを移す（docs/DESIGN.md §9.5）。 */
const fieldIds: Record<keyof Values, string> = {
  title: "question-title", categoryCode: "question-category", bodyMarkdown: "question-body",
};

function firstError(found: FieldErrors) {
  return (Object.keys(fieldIds) as (keyof Values)[]).find((name) => found[name]);
}

function focusFirstError(found: FieldErrors) {
  const first = firstError(found);
  if (first) document.getElementById(fieldIds[first])?.focus();
}

const fallbackErrors = {
  title: "タイトルは100文字以内で入力してください。",
  categoryCode: "カテゴリーを選んでください。",
  bodyMarkdown: "本文は10,000文字以内で入力し、Markdownの書き方を確認してください。",
};

export function QuestionForm({ categories, cancelHref, edit }: {
  categories: Category[];
  cancelHref: string;
  edit?: Edit;
}) {
  const router = useRouter();
  /** 本文の初期値。画面が動き始める前に書き換えていれば、その値にする（ほかの欄は、動き始めても値が変わらない）。 */
  const [initialBody] = useEarlyText(fieldIds.bodyMarkdown, edit?.values.bodyMarkdown ?? "");
  const [sending, setSending] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState("");
  const focusedError = useFocusedFieldError();
  const [conflict, setConflict] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<{ body: string; key: string } | null>(null);
  // 送信中はカテゴリーの選択欄を無効にしているため、サーバーが返した誤りの欄へは、送信中の状態が解けて
  // 欄が再び有効になった後（描画の後）にフォーカスを移す。無効の欄に focus() を呼んでも移らない。
  const focusAfterSending = useRef<FieldErrors | null>(null);
  useEffect(() => {
    if (sending || !focusAfterSending.current) return;
    focusFirstError(focusAfterSending.current);
    focusAfterSending.current = null;
  }, [sending]);

  function showErrors(found: FieldErrors) {
    const first = firstError(found);
    setErrors(found);
    focusedError.update(first && fieldIds[first], first && found[first]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || conflict) return;
    const form = new FormData(event.currentTarget);
    const values = {
      title: String(form.get("title") ?? "").trim(),
      categoryCode: String(form.get("categoryCode") ?? ""),
      bodyMarkdown: String(form.get("bodyMarkdown") ?? ""),
    };
    const found: FieldErrors = {};
    if (!values.title || [...values.title].length > 100) found.title = fallbackErrors.title;
    if (!values.categoryCode) found.categoryCode = fallbackErrors.categoryCode;
    if (!values.bodyMarkdown.trim() || [...values.bodyMarkdown].length > 10_000) found.bodyMarkdown = fallbackErrors.bodyMarkdown;
    // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
    const invalid = Object.keys(found).length > 0;
    flushSync(() => {
      showErrors(found);
      setNotice(invalid ? "入力内容を確認してください。" : "");
    });
    if (invalid) {
      focusFirstError(found);
      return;
    }

    const body = JSON.stringify(edit ? { ...values, expectedVersion: edit.version } : values);
    const key = pending.current?.body === body ? pending.current.key : crypto.randomUUID();
    pending.current = { body, key };
    inFlight.current = true;
    setSending(true);
    try {
      const response = await fetch(edit ? `/api/v1/questions/${encodeURIComponent(edit.id)}` : "/api/v1/questions", {
        method: edit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body,
      });
      const result: SaveResponse | null = await response.json().catch(() => null);
      const resource = result?.data?.resource;
      if (response.ok && resource?.type === "question" && typeof resource.id === "string") {
        router.replace(`/questions/${encodeURIComponent(resource.id)}`);
        router.refresh();
        return;
      }
      if (!result || response.ok || response.status >= 500) throw new Error("Save result unavailable");
      pending.current = null;
      if (response.status === 409 && result.error?.code === "VERSION_CONFLICT") {
        setConflict(true);
        setNotice("質問が更新されています。入力内容を控えてから、最新の内容を読み込んでください。");
      } else if (response.status === 422) {
        const fieldErrors: FieldErrors = {};
        for (const { path, message } of result.error?.fields ?? []) {
          if (path === "title" || path === "categoryCode" || path === "bodyMarkdown") {
            fieldErrors[path] ??= message || fallbackErrors[path];
          }
        }
        showErrors(fieldErrors);
        setNotice("入力内容を確認してください。");
        focusAfterSending.current = fieldErrors;
      } else if ([401, 403, 404].includes(response.status)) {
        setNotice("現在この質問を保存できません。ログイン状態や投稿・編集の権限を確認してください。");
      } else {
        setNotice("質問を保存できませんでした。時間をおいてもう一度お試しください。");
      }
    } catch {
      setNotice("保存結果を確認できませんでした。内容を変えずにもう一度送信すると、同じ操作として確認できます。");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return (
    <div className={styles.layout}>
      {/* 編集では、「戻る」で開いたときに古い内容を復元させない（use-early-input.ts）。 */}
      <form className={styles.form} method="post" onSubmit={submit} noValidate aria-busy={sending} autoComplete={edit ? "off" : undefined}>
        {notice ? (
          <p key={focusedError.attempt} className={styles.formError} role="alert">
            {notice}
            {focusedError.message ? <VisuallyHidden>{focusedError.message}</VisuallyHidden> : null}
          </p>
        ) : null}
        <Field>
          <FieldLabel htmlFor="question-title" required>タイトル</FieldLabel>
          <TextInput id="question-title" name="title" required readOnly={sending}
            defaultValue={edit?.values.title} aria-invalid={Boolean(errors.title)}
            aria-describedby={errors.title ? "question-title-help question-title-error" : "question-title-help"} />
          <FieldHint id="question-title-help">100文字以内</FieldHint>
          {errors.title ? <FieldError id="question-title-error">{errors.title}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="question-category" required>カテゴリー</FieldLabel>
          <Select id="question-category" name="categoryCode" required disabled={sending}
            defaultValue={edit?.values.categoryCode ?? ""} aria-invalid={Boolean(errors.categoryCode)}
            aria-describedby={errors.categoryCode ? "question-category-error" : undefined}>
            <option value="">選択してください</option>
            {categories.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </Select>
          {errors.categoryCode ? <FieldError id="question-category-error">{errors.categoryCode}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="question-body" required>本文</FieldLabel>
          <TextArea id="question-body" name="bodyMarkdown" required readOnly={sending}
            rows={12} defaultValue={initialBody} aria-invalid={Boolean(errors.bodyMarkdown)}
            aria-describedby={errors.bodyMarkdown ? "question-body-help question-body-error" : "question-body-help"} />
          <FieldHint id="question-body-help">
            10,000文字以内。Markdownが使えます。HTML、脚注、HTTP・HTTPS以外のリンクは使えません。
            山かっこを文字として書くときはコード（`）で囲んでください。
          </FieldHint>
          {errors.bodyMarkdown ? <FieldError id="question-body-error">{errors.bodyMarkdown}</FieldError> : null}
        </Field>
        <div className={styles.actions}>
          <Button type="submit" pill pending={sending} disabled={conflict}>
            {sending ? "送信中…" : edit ? "保存する" : "投稿する"}
          </Button>
          {conflict ? <Button variant="text" type="button" onClick={() => window.location.reload()}>
            最新の内容を読み込む
          </Button> : null}
          <Link className={buttonClassName({ variant: "quiet" })} href={cancelHref}>キャンセル</Link>
        </div>
      </form>
      <MarkdownTips />
    </div>
  );
}

/** 本文の書き方の補足（docs/DESIGN.md §9.5）。広い画面はフォームの右、狭い画面はフォームの下に置く。 */
function MarkdownTips() {
  const tips = [["箇条書き", "- 項目"], ["強調", "**文字**"], ["コード", "`code`"], ["リンク", "[文字](https://…)"]] as const;
  return (
    <aside className={styles.tips} aria-labelledby="markdown-tips">
      <h2 id="markdown-tips" className={styles.tipsTitle}>Markdownの書き方</h2>
      <dl className={styles.tipsList}>
        {tips.map(([term, example]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd><code>{example}</code></dd>
          </div>
        ))}
      </dl>
      <p className={styles.tipsNote}>HTML、脚注、HTTP・HTTPS以外のリンクは使えません。画像は添付できません。</p>
    </aside>
  );
}
