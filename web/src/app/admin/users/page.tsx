import type { Metadata } from "next";
import Link from "next/link";
import { adminUserBaseRoles, adminUserManagerRoles, adminUserStatuses, listAdminUsers, parseAdminUsers } from "@/admin/users";
import { ApiError } from "@/api/response";
import listStyles from "@/app/notices/notices.module.css";
import { readAdmin } from "@/auth/admin";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { PlusIcon } from "@/components/icons/Icons";
import { buttonClassName } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { readAdminListUrl, selectedOption } from "../admin-list";
import { AdminHeader, AdminListError, AdminResults, AdminRow } from "../admin-parts";
import { accountStatusLabels, baseRoleLabels, managerRoleLabels } from "../labels";
import manageStyles from "../manage.module.css";
import { UserBadges, userName } from "./user-badges";
import { UserSearchForm } from "./user-search-form";

export const metadata: Metadata = { title: "ユーザー管理" };
const path = "/admin/users";

const all = { value: "", label: "すべて" };
const userFilters = [
  { name: "baseRole", legend: "所属", options: [all, ...adminUserBaseRoles.map((value) => ({ value, label: baseRoleLabels[value] }))] },
  { name: "accountStatus", legend: "アカウント", options: [all, ...adminUserStatuses.map((value) => ({ value, label: accountStatusLabels[value] }))] },
  { name: "managerRole", legend: "管理権限", options: [all, ...adminUserManagerRoles.map((value) => ({ value, label: managerRoleLabels[value] }))] },
];
/** 空欄（「すべて」と未入力のキーワード）を指定なしとして扱う条件。 */
const optionalParams = ["q", ...userFilters.map(({ name }) => name)];

/** AD-10 ユーザー管理の一覧（docs/DESIGN.md §9.16）。 */
export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell, access } = await requireAdminScreen("any", path, params);
  const denied = <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  if (access === "denied") return denied;

  let result;
  try {
    const url = readAdminListUrl(path, Object.fromEntries(
      Object.entries(params).filter(([name, value]) => !(value === "" && optionalParams.includes(name))),
    ));
    const query = parseAdminUsers(url.apiUrl);
    const { data, page } = await readForScreen((db) =>
      readAdmin(db, viewer.userId, (reader, current) => listAdminUsers(reader, current, query)));
    result = { url, page, items: data.items };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === "FORBIDDEN") return denied;
    if (error.code !== "BAD_REQUEST" && error.code !== "INVALID_CURSOR") throw error;
  }

  const q = typeof params.q === "string" ? params.q : "";
  const fields = userFilters.map((filter) => ({ ...filter, value: selectedOption(params, filter.name, filter.options, "") }));
  const summary = fields.map(({ legend, value, options }) =>
    value ? options.find((option) => option.value === value)!.label : `すべての${legend}`).join("・");

  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="USERS" title="ユーザー管理" backHref="/admin" backLabel="管理エリアへ"
        actions={viewer.roles.schoolManager ? (
          <Link href="/admin/users/new" className={buttonClassName({ variant: "secondary", className: manageStyles.bandButton })}>
            <PlusIcon size={18} />アカウントを発行
          </Link>
        ) : null} />
      <div className={listStyles.page}>
        <UserSearchForm key={JSON.stringify([q, ...fields.map(({ value }) => value)])} path={path} q={q} summary={summary}
          searchesUsername={viewer.roles.schoolManager}
          applied={fields.some(({ value }) => value !== "")} fields={fields} />
        {!result ? (
          <AdminListError message="検索条件またはページを確認してください。" firstHref={path} linkLabel="条件を解除する" />
        ) : (
          <AdminResults heading="利用者" emptyTitle="条件に一致する利用者はいません。" pagerLabel="利用者一覧のページ"
            url={result.url} page={result.page}>
            {result.items.map((user) => (
              <AdminRow key={user.userId} href={`${path}/${encodeURIComponent(user.userId)}`} title={userName(user)}
                badges={<UserBadges user={user} />}>
                <span>ID {user.userId}</span>
              </AdminRow>
            ))}
          </AdminResults>
        )}
      </div>
    </AppShell>
  );
}
