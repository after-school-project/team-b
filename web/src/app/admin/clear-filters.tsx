"use client";

import Link from "next/link";
import listStyles from "@/app/notices/notices.module.css";
import { requestResultsFocus } from "@/app/results-focus";

/** 検索の「条件をクリア」。同じタブで開くときは、移った先で結果の見出しへフォーカスを移す。 */
export function ClearFilters({ href }: { href: string }) {
  return (
    <p className={listStyles.clear}>
      <Link href={href} onClick={(event) => {
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) requestResultsFocus(href);
      }}>条件をクリア</Link>
    </p>
  );
}
