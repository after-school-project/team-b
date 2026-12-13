import Link from "next/link";
import type { ReactNode } from "react";
import { AppNavigation } from "./AppNavigation";
import type { AppShellViewer } from "./navigation";
import { SchoolLogo } from "./SchoolLogo";
import styles from "./AppShell.module.css";

export type AppShellProps = {
  /** サーバーで現在の利用資格・管理権限を確認した結果。クライアントの値で管理導線を出さない。 */
  viewer: AppShellViewer;
  /**
   * 通知の未読件数。省略時は `viewer.unreadNotificationCount`（`requireAppScreen` がサーバーで数えた値）を使う。
   * 仮の値を表示する開発用プレビューだけが指定する。未指定・0件はバッジを表示しない。
   */
  unreadNotificationCount?: number;
  children: ReactNode;
};

/**
 * ログイン後の画面で共通利用するレイアウト（SCR-01。docs/DESIGN.md §4.2・§7）。
 * ヘッダー（ロゴとアプリ名、主要メニュー、管理エリアへの導線、通知、マイメニュー、狭い画面のメニュー）・本文・フッター。
 */
export function AppShell({ viewer, unreadNotificationCount = viewer.unreadNotificationCount, children }: AppShellProps) {
  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main-content">
        本文へ移動
      </a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <AppBrandLink className={styles.brand} />
          <AppNavigation viewer={viewer} unreadNotificationCount={unreadNotificationCount} />
        </div>
      </header>
      <main id="main-content" className={styles.main} tabIndex={-1}>
        {children}
      </main>
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <AppBrandLink className={styles.footerBrand} logoClassName={styles.footerLogo} />
          <p className={styles.copyright}>© AFTER SCHOOL PROJECT</p>
        </div>
      </footer>
    </div>
  );
}

/**
 * ロゴとアプリ名のホームへのリンク（§4.2）。ロゴの画像は読み上げず、リンクの名前は「After School Project ホーム」にする。
 * 共通ナビを出さない状態の画面（ページが見つかりません・画面を表示できません）でも使う。
 */
export function AppBrandLink({ className, logoClassName }: { className?: string; logoClassName?: string }) {
  return (
    <Link className={className} href="/" aria-label="After School Project ホーム">
      <SchoolLogo className={logoClassName} />
      <span className={styles.brandName}>After School Project</span>
    </Link>
  );
}
