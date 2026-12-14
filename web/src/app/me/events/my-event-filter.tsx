"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import listStyles from "@/app/notices/notices.module.css";
import myStyles from "@/app/me/notices/my-notices.module.css";
import { requestResultsFocus } from "@/app/results-focus";
import { Button, ChoiceChips, FilterDisclosure } from "@/components/ui";
import { cx } from "@/components/ui/cx";

export const myEventStateOptions = [
  { value: "all", label: "すべて" },
  { value: "pending", label: "審査中" },
  { value: "rejected", label: "却下" },
  { value: "withdrawn", label: "取り下げ済み" },
  { value: "scheduled", label: "開催予定" },
  { value: "ended", label: "開催終了" },
  { value: "cancelled", label: "開催中止" },
];

export const myEventSortOptions = [
  { value: "created_desc", label: "登録日時が新しい順" },
  { value: "starts_asc", label: "開催日時が近い順" },
];

/** 折りたたみの見出しに出す現在の条件。例：「すべての状態・登録日時が新しい順」。 */
function filterSummary(state: string, sort: string) {
  const stateLabel = state === "all" ? "すべての状態" : (myEventStateOptions.find(({ value }) => value === state)?.label ?? "すべての状態");
  const sortLabel = myEventSortOptions.find(({ value }) => value === sort)?.label ?? myEventSortOptions[0].label;
  return `${stateLabel}・${sortLabel}`;
}

/**
 * 自分のイベントの絞り込み（EV-04。docs/DESIGN.md §9.12）。状態・並び順を「絞り込み」の折りたたみに入れる（キーワード検索はない。EV-18）。
 * 送る値は置き換える前の選択欄と同じ GET の値（state・sort）。JavaScript がなくても通常の GET 送信で使える。
 * JavaScript があるときは、同じ値の URL へ画面内で移り、結果の見出しへフォーカスを移す。
 */
export function MyEventFilter({ state, sort }: { state: string; sort: string }) {
  const router = useRouter();

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.append(name, String(value));
    const href = `/me/events?${query}`;
    requestResultsFocus(href);
    router.push(href);
  }

  return (
    <form className={cx(listStyles.search, myStyles.filterForm)} action="/me/events" method="get"
      aria-label="自分のイベントの絞り込み" onSubmit={navigate}>
      <FilterDisclosure summary={filterSummary(state, sort)} applied={state !== "all" || sort !== "created_desc"}>
        <ChoiceChips name="state" legend="状態" defaultValue={state} options={myEventStateOptions} />
        <ChoiceChips name="sort" legend="並び順" defaultValue={sort} options={myEventSortOptions} />
        <div className={myStyles.filterActions}>
          <Button type="submit" variant="secondary">表示する</Button>
        </div>
      </FilterDisclosure>
    </form>
  );
}
