"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent, MouseEvent } from "react";
import { requestResultsFocus } from "@/app/results-focus";
import searchStyles from "@/app/questions/page.module.css";
import { SearchIcon } from "@/components/icons/Icons";
import {
  Button, buttonClassName, ChoiceChips, Field, FieldError, FieldHint, FieldLabel, FilterDisclosure, TextInput,
} from "@/components/ui";
import { holdingLabels } from "./labels";
import styles from "./events.module.css";

/** キーワードの欄の ID。キーワードが長すぎるときのフォーカス先。 */
export const eventKeywordId = "event-q";

export const eventStateOptions = [
  { value: "all", label: "すべて" },
  { value: "scheduled", label: holdingLabels.scheduled },
  { value: "ended", label: holdingLabels.ended },
  { value: "cancelled", label: holdingLabels.cancelled },
];

export const eventSortOptions = [
  { value: "created_desc", label: "登録日時が新しい順" },
  { value: "starts_asc", label: "開催日時が近い順" },
];

/** 折りたたみの見出しに出す現在の条件。例：「すべての開催状態・登録日時が新しい順」。 */
function filterSummary(state: string, sort: string) {
  const holding = state === "all" ? "すべての開催状態" : (eventStateOptions.find(({ value }) => value === state)?.label ?? "すべての開催状態");
  const order = eventSortOptions.find(({ value }) => value === sort)?.label ?? eventSortOptions[0].label;
  return `${holding}・${order}`;
}

/**
 * イベント一覧の検索（EV-01。docs/DESIGN.md §9.12）。キーワードの欄と、開催状態・並び順の絞り込み（折りたたみ・ピル型の選択肢）。
 * 送る値は置き換える前の選択欄と同じ GET の値（q・state・sort）。JavaScript がなくても通常の GET 送信で使える。
 * JavaScript があるときは、同じ値の URL へ画面内で移り、結果の見出しへフォーカスを移す（キーワードが長すぎるときは、
 * サーバーの検証の結果を受けてキーワードの欄へ移す）。
 */
export function EventSearchForm({ q, state, sort, keywordError, showClear }: {
  q: string;
  state: string;
  sort: string;
  /** キーワードの修正が必要な場合の案内。 */
  keywordError?: string;
  /** 「条件をクリア」を出すか（条件・並び順・ページのどれかが初期と違う、またはキーワードの誤りがある）。 */
  showClear: boolean;
}) {
  const router = useRouter();

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // 通常の GET 送信と同じ形（空欄も含めて欄の順）で URL を作る。
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.append(name, String(value));
    const href = `/events?${query}`;
    requestResultsFocus(href);
    router.push(href);
  }

  function clear(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // 条件なしの2ページ目などからのクリアでは入力欄が作り直されないため、未送信の入力をここで初期値（条件なし）へ戻す。
    event.currentTarget.closest("form")?.reset();
    requestResultsFocus("/events");
  }

  return (
    <form className={searchStyles.search} action="/events" method="get" role="search" aria-label="イベントの検索条件" onSubmit={navigate}>
      {keywordError ? <p className={searchStyles.formError} role="alert">検索条件を確認してください。</p> : null}
      <Field>
        <FieldLabel htmlFor={eventKeywordId}>キーワード</FieldLabel>
        <div className={searchStyles.keyword}>
          <SearchIcon className={searchStyles.keywordIcon} size={20} />
          {/* maxLength は付けない。UTF-16単位で切り詰められ、サーバーのコードポイントの検証（API設計書 §3）と合わない。 */}
          <TextInput
            id={eventKeywordId}
            type="search"
            name="q"
            className={searchStyles.keywordInput}
            defaultValue={q}
            aria-invalid={keywordError ? true : undefined}
            aria-describedby={keywordError ? "event-q-error event-q-help" : "event-q-help"}
          />
        </div>
        {keywordError ? <FieldError id="event-q-error">{keywordError}</FieldError> : null}
        <FieldHint id="event-q-help">イベントのタイトルと内容から探します。</FieldHint>
      </Field>
      <FilterDisclosure summary={filterSummary(state, sort)} applied={state !== "all" || sort !== "created_desc"}
        className={searchStyles.filters}>
        <ChoiceChips name="state" legend="開催状態" defaultValue={state} options={eventStateOptions} />
        <ChoiceChips name="sort" legend="並び順" defaultValue={sort} options={eventSortOptions} />
      </FilterDisclosure>
      <div className={styles.searchActions}>
        <Button type="submit" wide>検索する</Button>
        {showClear ? (
          <Link className={buttonClassName({ variant: "text" })} href="/events" onClick={clear}>条件をクリア</Link>
        ) : null}
      </div>
    </form>
  );
}
