"use client";

import { useRouter } from "next/navigation";
import type { FormEvent, ReactNode } from "react";
import myStyles from "@/app/me/notices/my-notices.module.css";
import listStyles from "@/app/notices/notices.module.css";
import { requestResultsFocus } from "@/app/results-focus";
import { Button, ChoiceChips, FilterDisclosure } from "@/components/ui";
import { cx } from "@/components/ui/cx";

export type AdminFilterField = {
  name: string;
  legend: string;
  /** 選んでいる値。 */
  value: string;
  options: readonly { value: string; label: string }[];
};

/**
 * 管理エリアの一覧の絞り込み（docs/DESIGN.md §8.2・§9.13）。条件を「絞り込み」の折りたたみに入れ、既定の条件なら閉じて表示する。
 * JavaScript がなくても通常の GET 送信で使える。JavaScript があるときは、同じ値の URL へ画面内で移り、結果の見出しへフォーカスを移す。
 */
export function AdminFilter({ path, label, hidden = {}, summary, applied, fields, children }: {
  path: string;
  /** フォームの名前（例：「申請の絞り込み」）。 */
  label: string;
  /** 一緒に送る固定の値（表示中のタブなど）。 */
  hidden?: Record<string, string>;
  summary: ReactNode;
  applied: boolean;
  fields: readonly AdminFilterField[];
  children?: ReactNode;
}) {
  const router = useRouter();

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.append(name, String(value));
    const href = `${path}?${query}`;
    requestResultsFocus(href);
    router.push(href);
  }

  return (
    <form className={cx(listStyles.search, myStyles.filterForm)} action={path} method="get" aria-label={label} onSubmit={navigate}>
      {Object.entries(hidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <FilterDisclosure summary={summary} applied={applied}>
        {fields.map(({ name, legend, value, options }) => (
          <ChoiceChips key={name} name={name} legend={legend} defaultValue={value} options={options} />
        ))}
        {children}
        <div className={myStyles.filterActions}>
          <Button type="submit" variant="secondary">適用</Button>
        </div>
      </FilterDisclosure>
    </form>
  );
}
