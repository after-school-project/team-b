"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { requestResultsFocus } from "@/app/results-focus";
import { Button, ChoiceChips, FilterDisclosure } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import listStyles from "@/app/notices/notices.module.css";
import styles from "./my-notices.module.css";

export const stateOptions = [
  { value: "all", label: "すべて" },
  { value: "public", label: "公開中" },
  { value: "pending", label: "審査中" },
  { value: "rejected", label: "却下" },
  { value: "withdrawn", label: "取り下げ済み" },
  { value: "deleted", label: "削除済み" },
];

export const sortOptions = [
  { value: "created_desc", label: "作成日時の新しい順" },
  { value: "updated_desc", label: "更新日時の新しい順" },
];

/** 折りたたみの見出しに出す現在の条件。例：「すべての状態・作成日時の新しい順」。 */
function filterSummary(state: string, sort: string) {
  const stateLabel = state === "all" ? "すべての状態" : (stateOptions.find(({ value }) => value === state)?.label ?? "すべての状態");
  const sortLabel = sortOptions.find(({ value }) => value === sort)?.label ?? sortOptions[0].label;
  return `${stateLabel}・${sortLabel}`;
}

/**
 * 自分のお知らせの絞り込み（NO-04。docs/DESIGN.md §9.11）。状態・並び順を「絞り込み」の折りたたみに入れる。
 * 送る値は `web/` の GET の値（state・sort）と同じ。JavaScript がなくても通常の GET 送信で使える。
 * JavaScript があるときは、同じ値の URL へ画面内で移り、結果の見出しへフォーカスを移す。
 */
export function MyNoticeFilter({ state, sort }: { state: string; sort: string }) {
  const router = useRouter();

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.append(name, String(value));
    const href = `/me/notices?${query}`;
    requestResultsFocus(href);
    router.push(href);
  }

  return (
    <form className={cx(listStyles.search, styles.filterForm)} action="/me/notices" method="get"
      aria-label="自分のお知らせの絞り込み" onSubmit={navigate}>
      <FilterDisclosure summary={filterSummary(state, sort)} applied={state !== "all" || sort !== "created_desc"}>
        <ChoiceChips name="state" legend="状態" defaultValue={state} options={stateOptions} />
        <ChoiceChips name="sort" legend="並び順" defaultValue={sort} options={sortOptions} />
        <div className={styles.filterActions}>
          <Button type="submit" variant="secondary">適用</Button>
        </div>
      </FilterDisclosure>
    </form>
  );
}
