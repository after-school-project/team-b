"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import myStyles from "@/app/me/notices/my-notices.module.css";
import listStyles from "@/app/notices/notices.module.css";
import { requestResultsFocus } from "@/app/results-focus";
import { SearchIcon } from "@/components/icons/Icons";
import { Button, ChoiceChips, Field, FieldHint, FieldLabel, FilterDisclosure, TextInput } from "@/components/ui";
import type { AdminFilterField } from "../admin-filter";
import { ClearFilters } from "../clear-filters";
import manageStyles from "../manage.module.css";

/**
 * 利用者の検索（AD-10。docs/DESIGN.md §9.16）。キーワードの欄の下に、所属・アカウント・管理権限を「絞り込み」の折りたたみで置く。
 * JavaScript がなくても通常の GET 送信で使える。JavaScript があるときは、同じ値の URL へ画面内で移り、結果の見出しへフォーカスを移す。
 */
export function UserSearchForm({ path, q, summary, searchesUsername, applied, fields }: {
  path: string;
  q: string;
  summary: string;
  /** ログインIDからも探せるか（学校管理者だけ）。 */
  searchesUsername: boolean;
  /** 絞り込みを指定しているか（キーワードは含まない）。 */
  applied: boolean;
  fields: readonly AdminFilterField[];
}) {
  const router = useRouter();

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // 通常の GET 送信と同じ形で URL を作る。
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.append(name, String(value));
    const href = `${path}?${query}`;
    requestResultsFocus(href);
    router.push(href);
  }

  return (
    <form className={listStyles.search} action={path} method="get" role="search" aria-label="利用者の検索" onSubmit={navigate}>
      <Field>
        <FieldLabel htmlFor="user-q">キーワード</FieldLabel>
        <div className={listStyles.searchRow}>
          <div className={listStyles.keyword}>
            <SearchIcon className={listStyles.keywordIcon} size={20} />
            <TextInput id="user-q" type="search" name="q" className={listStyles.keywordInput} defaultValue={q} aria-describedby="user-q-help" />
          </div>
          <Button type="submit" className={listStyles.searchButton}>検索する</Button>
        </div>
        <FieldHint id="user-q-help">{searchesUsername ? "公開表示名・ユーザーID・ログインIDから探します。" : "公開表示名・ユーザーIDから探します。"}</FieldHint>
      </Field>
      <FilterDisclosure summary={summary} applied={applied} className={manageStyles.filters}>
        {fields.map(({ name, legend, value, options }) => (
          <ChoiceChips key={name} name={name} legend={legend} defaultValue={value} options={options} />
        ))}
        <div className={myStyles.filterActions}>
          <Button type="submit" variant="secondary">適用</Button>
        </div>
      </FilterDisclosure>
      {q.trim() || applied ? <ClearFilters href={path} /> : null}
    </form>
  );
}
