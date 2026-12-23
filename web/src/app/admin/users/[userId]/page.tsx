import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadAdminUser, profileHidingFor, type AdminUserOverview } from "@/admin/users";
import { userId as userIdSchema, uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import detailStyles from "@/app/me/notices/my-notices.module.css";
import { readAdmin } from "@/auth/admin";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { readForScreen } from "@/db/screen-read";
import { StatusBadge } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { AdminDetail, AdminHeader } from "../../admin-parts";
import { accountStatusLabels, baseRoleLabels, managerRoleLabels } from "../../labels";
import manageStyles from "../../manage.module.css";
import reportStyles from "../../reports/reports.module.css";
import { UserBadges, userName } from "../user-badges";
import { IdentityPanel } from "./identity-panel";
import { UserOperations } from "./user-operations";

export const metadata: Metadata = { title: "ユーザー管理" };

function roleLabels({ roles }: AdminUserOverview): string[] {
  return [...roles.schoolManager ? [managerRoleLabels.school] : [], ...roles.appManager ? [managerRoleLabels.app] : []];
}

/** AD-11 利用者の詳細と、停止・権限・プロフィールの非表示の操作（docs/DESIGN.md §9.16）。 */
export default async function AdminUserPage({ params, searchParams }: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { userId } = await params;
  const query = await searchParams;
  const source = uuid.safeParse(query.sourceCaseId);
  const { viewer, shell, access } = await requireAdminScreen(
    "any", `/admin/users/${encodeURIComponent(userId)}`, query,
  );
  const denied = <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  if (access === "denied") return denied;
  if (!userIdSchema.safeParse(userId).success) notFound();

  let user: AdminUserOverview;
  try {
    user = await readForScreen((db) => readAdmin(db, viewer.userId, (reader, current) => loadAdminUser(reader, current, userId)));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    if (error instanceof ApiError && error.code === "FORBIDDEN") return denied;
    throw error;
  }
  const roles = roleLabels(user);
  const hidden = user.profileState !== "public";

  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="USER" title={user.displayName ?? "非表示のプロフィール"}
        backHref={source.success ? `/admin/reports/${source.data}` : "/admin/users"}
        backLabel={source.success ? "通報案件へ" : "利用者一覧へ"}
        badges={<>
          <UserBadges user={user} />
          {hidden ? <StatusBadge tone="warning">プロフィール非表示</StatusBadge> : null}
        </>} />
      <AdminDetail sideTitle="利用者の管理" side={
        <UserOperations key={user.userId} userId={user.userId} name={userName(user)} version={user.version}
          suspension={user.capabilities.canSuspend ? "suspend" : user.capabilities.canResume ? "resume" : null}
          appManager={user.roles.appManager} canChangeAppManager={user.capabilities.canChangeAppManager}
          hiding={profileHidingFor(user)} sourceCaseId={source.data} username={user.username} canResetPassword={user.capabilities.canResetPassword} />
      }>
        <section className={detailStyles.panel} aria-labelledby="admin-user-summary">
          <h2 id="admin-user-summary" className={detailStyles.panelTitle}>利用者の情報</h2>
          <dl className={cx(reportStyles.facts, manageStyles.userFacts)}>
            <div><dt>ユーザーID</dt><dd>{user.userId}</dd></div>
            {user.username === undefined ? null : <div><dt>ログインID</dt><dd>{user.username ?? "なし"}</dd></div>}
            <div><dt>所属</dt><dd>{baseRoleLabels[user.baseRole]}
              {user.isGraduating ? <>{" "}<StatusBadge tone="info">卒業予定</StatusBadge></> : null}</dd></div>
            <div><dt>管理権限</dt><dd>{roles.length ? roles.join("・") : "なし"}</dd></div>
            <div><dt>アカウント</dt><dd>
              <StatusBadge tone={user.accountStatus === "active" ? "success" : "danger"}>{accountStatusLabels[user.accountStatus]}</StatusBadge>
            </dd></div>
            <div><dt>プロフィール</dt><dd>
              <StatusBadge tone={hidden ? "warning" : "success"}>{hidden ? "非表示" : "公開中"}</StatusBadge>
            </dd></div>
            {user.suspensionReason ? <>
              <div><dt>本人向け理由</dt><dd>{user.suspensionReason.publicReason}</dd></div>
              <div><dt>内部理由</dt><dd>{user.suspensionReason.internalReason}</dd></div>
            </> : null}
          </dl>
          {!hidden ? (
            <div className={manageStyles.inlineLinks}>
              <Link href={`/users/${encodeURIComponent(user.userId)}`}>公開プロフィールを見る</Link>
            </div>
          ) : null}
        </section>
        {user.capabilities.canViewIdentity ? <IdentityPanel key={user.userId} userId={user.userId} /> : null}
      </AdminDetail>
    </AppShell>
  );
}
