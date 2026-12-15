import type { Metadata } from "next";
import Link from "next/link";
import { loadAdminDashboard } from "@/admin/dashboard";
import { ApiError } from "@/api/response";
import { readAdmin } from "@/auth/admin";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { ArrowRightIcon, ChevronRightIcon } from "@/components/icons/Icons";
import { PageHeader } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { readForScreen } from "@/db/screen-read";
import styles from "./dashboard.module.css";

export const metadata: Metadata = { title: "管理エリア" };

/**
 * AD-01 管理ホーム（docs/DESIGN.md §9.6）。対応待ちの件数のカードと管理メニュー。
 * 項目は、サーバーで確認した権限（`navigation`）で絞り込む。
 */
export default async function AdminDashboardPage() {
  const { viewer, shell, access } = await requireAdminScreen("any", "/admin");
  const denied = <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  if (access === "denied") return denied;

  let dashboard;
  try {
    dashboard = await readForScreen((db) => readAdmin(db, viewer.userId, loadAdminDashboard));
  } catch (error) {
    if (error instanceof ApiError && error.code === "FORBIDDEN") return denied;
    throw error;
  }
  const { counts, navigation } = dashboard;
  const cards = [
    { enabled: navigation.canViewNotices, href: "/admin/notices", label: "お知らせの審査", count: counts.noticeRequests },
    { enabled: navigation.canViewEvents, href: "/admin/events", label: "イベントの審査", count: counts.eventRequests },
    { enabled: navigation.canViewReports, href: "/admin/reports", label: "未対応の通報", count: counts.unhandledReports },
  ];
  const menu = [
    { enabled: navigation.canViewUsers, href: "/admin/users", label: "ユーザー管理" },
    { enabled: navigation.canViewProfileReviews, href: "/admin/profile-reviews", label: "プロフィール再公開審査" },
    { enabled: navigation.canViewHandoffs, href: "/admin/reports?tab=handoff", label: "引継ぎ待ち案件" },
    { enabled: navigation.canViewGraduation, href: "/admin/graduation", label: "卒業区分変更" },
    { enabled: navigation.canViewAuditLogs, href: "/admin/audit-logs", label: "監査ログ" },
  ];
  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="ADMIN" title="管理エリア" tone="admin" description="申請の審査・公開管理・利用者の管理を行えます。" />
      <div className={styles.page}>
        <section aria-labelledby="pending-work">
          <h2 className={styles.sectionTitle} id="pending-work">対応待ち</h2>
          <ul className={styles.cards}>
            {cards.filter(({ enabled }) => enabled).map(({ href, label, count }) => (
              <li key={href} className={cx(styles.card, count === 0 && styles.cardClear)}>
                <Link className={styles.cardLink} href={href}>{label}</Link>
                <p className={styles.cardCount}><span className={styles.number}>{count}</span>件</p>
                <ArrowRightIcon className={styles.cardArrow} size={20} />
              </li>
            ))}
          </ul>
        </section>
        <nav aria-labelledby="admin-menu">
          <h2 className={styles.sectionTitle} id="admin-menu">管理メニュー</h2>
          <ul className={styles.menuList}>
            {menu.filter(({ enabled }) => enabled).map(({ href, label }) => (
              <li key={href}>
                <Link className={styles.menuLink} href={href}>{label}<ChevronRightIcon size={20} /></Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </AppShell>
  );
}
