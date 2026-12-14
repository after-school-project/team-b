"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { requestResultsFocus } from "@/app/results-focus";
import { SearchIcon } from "@/components/icons/Icons";
import { Button, Field, FieldError, FieldHint, FieldLabel, TextInput } from "@/components/ui";
import styles from "./notices.module.css";

/** キーワードの欄の ID。キーワードが長すぎるときのフォーカス先。 */
export const noticeKeywordId = "notice-q";

/**
 * お知らせ一覧の検索（NO-01。docs/DESIGN.md §9.11）。検索はキーワードだけで、送る値は `web/` の GET の値（q）と同じ。
 * JavaScript がなくても通常の GET 送信で使える。JavaScript があるときは、同じ値の URL へ画面内で移り、結果の見出しへ
 * フォーカスを移す（キーワードが長すぎるときは、サーバーの検証の結果を受けてキーワードの欄へ移す）。
 */
export function NoticeSearchForm({ q, error }: { q: string; error?: string }) {
  const router = useRouter();

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // 通常の GET 送信と同じ形で URL を作る。
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.append(name, String(value));
    const href = `/notices?${query}`;
    requestResultsFocus(href);
    router.push(href);
  }

  return (
    <form className={styles.search} action="/notices" method="get" role="search" aria-label="お知らせを検索" onSubmit={navigate}>
      <Field>
        <FieldLabel htmlFor={noticeKeywordId}>キーワード</FieldLabel>
        <div className={styles.searchRow}>
          <div className={styles.keyword}>
            <SearchIcon className={styles.keywordIcon} size={20} />
            {/* maxLength は付けない。UTF-16単位で切り詰められ、サーバーのコードポイントの検証（API設計書 §3）と合わない。 */}
            <TextInput
              id={noticeKeywordId}
              type="search"
              name="q"
              className={styles.keywordInput}
              defaultValue={q}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "notice-q-error notice-q-help" : "notice-q-help"}
            />
          </div>
          <Button type="submit" className={styles.searchButton}>検索する</Button>
        </div>
        {error ? <FieldError id="notice-q-error" role="alert">{error}</FieldError> : null}
        <FieldHint id="notice-q-help">お知らせのタイトルと本文から探します。</FieldHint>
      </Field>
      {q.trim() || error ? (
        <p className={styles.clear}>
          <Link href="/notices" onClick={(event) => {
            if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) requestResultsFocus("/notices");
          }}>条件をクリア</Link>
        </p>
      ) : null}
    </form>
  );
}
