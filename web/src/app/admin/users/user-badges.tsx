import type { AdminUserOverview } from "@/admin/users";
import { StatusBadge } from "@/components/ui";
import { accountStatusLabels, baseRoleLabels, managerRoleLabels } from "../labels";

type UserSummary = Pick<AdminUserOverview, "baseRole" | "isGraduating" | "accountStatus" | "roles">;

/** 公開表示名。非表示のプロフィールは公開表示名がないため、利用者IDで区別する。 */
export function userName({ userId, displayName }: { userId: string; displayName: string | null }): string {
  return displayName ?? `表示名非公開（${userId}）`;
}

/** 所属・卒業予定・アカウント・管理権限のラベル（AD-10・AD-11。docs/DESIGN.md §9.16）。 */
export function UserBadges({ user }: { user: UserSummary }) {
  return (
    <>
      <StatusBadge tone="info">{baseRoleLabels[user.baseRole]}</StatusBadge>
      {user.isGraduating ? <StatusBadge tone="info">卒業予定</StatusBadge> : null}
      <StatusBadge tone={user.accountStatus === "active" ? "success" : "danger"}>{accountStatusLabels[user.accountStatus]}</StatusBadge>
      {user.roles.schoolManager ? <StatusBadge tone="info">{managerRoleLabels.school}</StatusBadge> : null}
      {user.roles.appManager ? <StatusBadge tone="info">{managerRoleLabels.app}</StatusBadge> : null}
    </>
  );
}
