import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ApiError } from "@/api/response";
import listStyles from "@/app/notices/notices.module.css";
import { NoticeDate } from "@/app/notices/components";
import type { Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import {
  listAdminNoticeRequests, listAdminNotices, parseAdminNoticeQuery, parseAdminNoticeRequestQuery,
} from "@/notices/admin";
import { AdminFilter } from "../admin-filter";
import { readAdminListUrl, selectedOption } from "../admin-list";
import { AdminHeader, AdminListError, AdminResults, AdminRow, AdminTabs } from "../admin-parts";
import { originLabels, publicationBadges, requestKindLabels, reviewBadges } from "./labels";

export const metadata: Metadata = { title: "お知らせの審査・公開管理" };

const listPath = "/admin/notices";
const publicationPath = `${listPath}?view=publication`;

const statusOptions = (["pending", "approved", "rejected"] as const).map((value) => ({ value, label: reviewBadges[value].text }));
const kindOptions = [
  { value: "all", label: "すべて" },
  { value: "new", label: requestKindLabels.new },
  { value: "edit", label: requestKindLabels.edit },
];
/** 削除済みの本文を閲覧できるのは学校管理者だけのため、選択肢も学校管理者だけに出す。 */
const stateOptions = (schoolManager: boolean) => [
  { value: "all", label: "すべて" },
  ...(["public", "hidden", "deleted"] as const).filter((value) => value !== "deleted" || schoolManager)
    .map((value) => ({ value, label: publicationBadges[value].text })),
];

async function loadList(params: ScreenSearchParams, publication: boolean, viewer: Viewer) {
  try {
    if (params.view !== undefined && params.view !== "publication") throw new ApiError("BAD_REQUEST");
    const url = readAdminListUrl(listPath, params);
    if (publication) {
      const input = parseAdminNoticeQuery(url.apiUrl);
      const { data, page } = await readForScreen((db) => listAdminNotices(db, viewer, input));
      return { kind: "publication", url, items: data.items, page } as const;
    }
    const input = parseAdminNoticeRequestQuery(url.apiUrl);
    const { data, page } = await readForScreen((db) => listAdminNoticeRequests(db, viewer, input));
    return { kind: "review", url, status: input.status, items: data.items, page } as const;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { kind: "invalid", message: error.code === "INVALID_CURSOR" ? "一覧の続きを表示できませんでした。"
      : error.code === "FORBIDDEN" ? "この公開状態の一覧を表示する権限がありません。"
        : "一覧の条件を確認してください。" } as const;
  }
}

/** AD-04 お知らせの審査・公開管理の一覧（docs/DESIGN.md §9.13）。「申請審査」と「公開管理」をタブで切り替える。 */
export default async function AdminNoticesPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell, access } = await requireAdminScreen("any", listPath, params);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;

  const publication = params.view === "publication";
  const result = await loadList(params, publication, viewer);

  let filter: ReactNode;
  if (publication) {
    const options = stateOptions(viewer.roles.schoolManager);
    const state = selectedOption(params, "state", options, "all");
    filter = (
      <AdminFilter key={`publication-${state}`} path={listPath} label="公開管理の絞り込み" hidden={{ view: "publication" }}
        summary={state === "all" ? "すべての公開状態" : options.find(({ value }) => value === state)!.label}
        applied={state !== "all"} fields={[{ name: "state", legend: "公開状態", value: state, options }]} />
    );
  } else {
    const status = selectedOption(params, "status", statusOptions, "pending");
    const kind = selectedOption(params, "kind", kindOptions, "all");
    filter = (
      <AdminFilter key={`review-${status}-${kind}`} path={listPath} label="申請の絞り込み"
        summary={`${statusOptions.find(({ value }) => value === status)!.label}・${
          kind === "all" ? "すべての申請種別" : kindOptions.find(({ value }) => value === kind)!.label}`}
        applied={status !== "pending" || kind !== "all"}
        fields={[
          { name: "status", legend: "審査状況", value: status, options: statusOptions },
          { name: "kind", legend: "申請種別", value: kind, options: kindOptions },
        ]} />
    );
  }

  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="REVIEW" title="お知らせの審査・公開管理" backHref="/admin" backLabel="管理エリアへ" />
      <div className={listStyles.page}>
        <AdminTabs label="お知らせの管理メニュー" tabs={[
          { href: listPath, label: "申請審査", current: !publication },
          { href: publicationPath, label: "公開管理", current: publication },
        ]} />
        {filter}
        {result.kind === "invalid" ? (
          <AdminListError message={result.message} firstHref={publication ? publicationPath : listPath} />
        ) : result.kind === "publication" ? (
          <AdminResults heading="お知らせ" emptyTitle="条件に合うお知らせはありません。" pagerLabel="公開管理の一覧のページ"
            url={result.url} page={result.page}>
            {result.items.map(({ notice, author }) => (
              <AdminRow key={notice.id} href={`${listPath}/${notice.id}`} title={notice.title} badges={<>
                <StatusBadge tone={publicationBadges[notice.publicationState].tone}>{publicationBadges[notice.publicationState].text}</StatusBadge>
                <StatusBadge tone="info">{originLabels[notice.originKind]}</StatusBadge>
              </>}>
                <span className={listStyles.author}>{author.displayName}</span>
                <span>更新 <NoticeDate value={notice.updatedAt} /></span>
              </AdminRow>
            ))}
          </AdminResults>
        ) : (
          <AdminResults heading={`${reviewBadges[result.status].text}の申請`}
            note={result.status === "pending" ? "受付の古い順に表示しています。" : undefined}
            emptyTitle={result.status === "pending" && params.kind !== "new" && params.kind !== "edit"
              ? "承認待ちの申請はありません。" : "条件に合う申請はありません。"}
            pagerLabel="申請の一覧のページ" url={result.url} page={result.page}>
            {result.items.map(({ request, title, applicant }) => (
              <AdminRow key={request.id} href={`${listPath}/${request.resourceId}?request=${request.id}`} title={title} badges={<>
                <StatusBadge tone={reviewBadges[request.status].tone}>{reviewBadges[request.status].text}</StatusBadge>
                <StatusBadge tone="info">{requestKindLabels[request.kind]}</StatusBadge>
                {request.status === "pending" && !request.canReview ? (
                  <StatusBadge tone="neutral">{applicant.userId === viewer.userId ? "自分の申請・審査不可" : "審査不可"}</StatusBadge>
                ) : null}
              </>}>
                <span className={listStyles.author}>{applicant.displayName}</span>
                <span>受付 <NoticeDate value={request.submittedAt} detailed /></span>
              </AdminRow>
            ))}
          </AdminResults>
        )}
      </div>
    </AppShell>
  );
}
