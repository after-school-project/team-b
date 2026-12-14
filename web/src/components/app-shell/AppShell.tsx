import Link from "next/link";
import type { ReactNode } from "react";
import { AppNavigation } from "./AppNavigation";
import { HeroHeaderLayout } from "./HeroHeader";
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
  /**
   * 全面のヒーローがある画面（ホーム。docs/DESIGN.md §7.1）。ヘッダーを画面の上に固定してヒーローに重ね、
   * 本文の余白と最大幅を外す（各領域が自分で幅をそろえる）。ヒーローは `useHeroHeaderPosition` でヘッダーの見え方を切り替える。
   */
  hero?: boolean;
  /**
   * ページの見出しの帯（`PageHeader` の `label`。docs/DESIGN.md §8.6）を画面の端まで広げる画面。本文の余白と最大幅を外し、
   * 帯の下の中身は各画面が幅をそろえる。`hero` の画面は常にこの形になる。
   */
  bleed?: boolean;
  children: ReactNode;
};

/**
 * ログイン後の画面で共通利用するレイアウト（SCR-01。docs/DESIGN.md §4.2・§7）。
 * ヘッダー（ロゴとアプリ名、主要メニュー、管理エリアへの導線、通知、マイメニュー、狭い画面のメニュー）・本文・フッター。
 */
export function AppShell({
  viewer, unreadNotificationCount = viewer.unreadNotificationCount, hero = false, bleed = false, children,
}: AppShellProps) {
  const headerContent = (
    <div className={styles.headerInner}>
      <AppBrandLink className={styles.brand} />
      <AppNavigation viewer={viewer} unreadNotificationCount={unreadNotificationCount} />
    </div>
  );
  const main = (
    <main id="main-content" className={hero || bleed ? styles.mainBleed : styles.main} tabIndex={-1}>
      {children}
    </main>
  );
  return (
    <div className={styles.shell}>
      <SkipLink href="#main-content" />
      {hero ? (
        <HeroHeaderLayout header={headerContent}>{main}</HeroHeaderLayout>
      ) : (
        <>
          <header className={styles.header}>{headerContent}</header>
          {main}
        </>
      )}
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
 * 「本文へ移動」のリンク。フォーカスしたときだけ左上に表示する（§11）。
 * 写真の上と白い背景の上のどちらにも出るため、白の枠の外側にネイビーの縁を付けた二色の枠にする（§3.4）。
 * AppShell を使わないログイン画面（AU-01）でも使う。
 */
export function SkipLink({ href }: { href: `#${string}` }) {
  return (
    <a className={styles.skipLink} href={href}>
      本文へ移動
    </a>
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
