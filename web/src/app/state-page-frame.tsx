import type { ReactNode } from "react";
import { SchoolLogo } from "@/components/app-shell/SchoolLogo";
import styles from "./state-page.module.css";

/**
 * 状態の画面（ページが見つかりません・画面を表示できません）の枠（docs/DESIGN.md §9.21）。
 * どちらもセッションを読まずに表示するため、共通ナビは出さず、上の白い帯にロゴとアプリ名だけを置く。
 */
export function StatePageFrame({ children }: { children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <span className={styles.brand}>
          <SchoolLogo />
          <span className={styles.brandName}>After School Project</span>
        </span>
      </header>
      <main className={styles.page}>{children}</main>
    </div>
  );
}
