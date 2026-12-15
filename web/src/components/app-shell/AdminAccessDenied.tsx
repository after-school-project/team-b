import Link from "next/link";
import listStyles from "@/app/notices/notices.module.css";
import { PageHeader } from "@/components/ui";
import styles from "./AdminAccessDenied.module.css";

/**
 * 管理エリアの画面を、管理権限が足りない利用者が開いた場合の表示（`requireAdminScreen` が `denied` の場合）。
 * 管理データを返さず、権限変更の案内と一般ホームへの導線だけを表示する（画面遷移・状態遷移設計書 §4、docs/DESIGN.md §9.17）。
 * どの権限が足りないかは示さない。`AppShell`（`bleed`）の中に置く。
 */
export function AdminAccessDenied() {
  return (
    <>
      <PageHeader label="ADMIN" title="管理エリア" tone="admin" />
      <div className={listStyles.page}>
        <section className={listStyles.empty} role="alert">
          <h2 className={listStyles.emptyTitle}>この画面を利用する権限がありません。</h2>
          <p className={listStyles.emptyText}>管理権限がないか、権限が変更された可能性があります。一般の機能は引き続き利用できます。</p>
          <p className={listStyles.emptyText}><Link className={styles.homeLink} href="/">ホームへ戻る</Link></p>
        </section>
      </div>
    </>
  );
}
