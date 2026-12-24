import type { Metadata } from "next";
import { accountYearRanges } from "@/admin/account-options";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { AdminHeader } from "../../admin-parts";
import { AccountIssue } from "./account-issue";

export const metadata: Metadata = { title: "アカウントを発行" };

/** AD-12 アカウント発行（docs/DESIGN.md §9.23）。学校管理者だけ。発行の可否は、送信のたびにAPIでも確認する。 */
export default async function AccountIssuePage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const { shell, access } = await requireAdminScreen("school", "/admin/users/new", await searchParams);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="ACCOUNT" title="アカウントを発行" backHref="/admin/users" backLabel="利用者一覧へ" />
      {/* 端末の時計に左右されないよう、選べる年度はサーバーの時刻で決める。 */}
      <AccountIssue years={accountYearRanges(new Date())} />
    </AppShell>
  );
}
