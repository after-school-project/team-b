import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ApiError } from "@/api/response";
import { formatEventDay, formatEventEnd, HoldingBadge } from "@/app/events/event-parts";
import { formatTime } from "@/app/home-format";
import { htmlDateTime } from "@/app/html-date-time";
import { NoticeDate } from "@/app/notices/components";
import listStyles from "@/app/notices/notices.module.css";
import { readAdmin } from "@/auth/admin";
import type { Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import {
  listAdminEventRequests, listAdminEvents, parseAdminEventQuery, parseAdminEventRequestQuery, syncEndedEventRequests,
  type AdminEventRequestRow,
} from "@/events/admin";
import { AdminFilter } from "../admin-filter";
import { readAdminListUrl, selectedOption } from "../admin-list";
import { AdminHeader, AdminListError, AdminResults, AdminRow, AdminTabs } from "../admin-parts";
import { originLabels, publicationBadges, requestKindLabels, reviewBadges } from "./labels";

export const metadata: Metadata = { title: "イベントの審査・公開管理" };

const listPath = "/admin/events";
const publicationPath = `${listPath}?view=publication`;

const statusOptions = [
  ...(["pending", "approved", "rejected"] as const).map((value) => ({ value, label: reviewBadges[value].text })),
  { value: "all", label: "すべて（取り下げ済みを含む）" },
];
const kindOptions = [
  { value: "all", label: "すべて" },
  { value: "new", label: requestKindLabels.new },
  { value: "edit", label: requestKindLabels.edit },
];
const stateOptions = [
  { value: "all", label: "すべて" },
  ...(["public", "hidden"] as const).map((value) => ({ value, label: publicationBadges[value].text })),
];

async function loadList(params: ScreenSearchParams, publication: boolean, viewer: Viewer) {
  try {
    if (params.view !== undefined && params.view !== "publication") throw new ApiError("BAD_REQUEST");
    const url = readAdminListUrl(listPath, params);
    if (publication) {
      const input = parseAdminEventQuery(url.apiUrl);
      const { data, page } = await readForScreen(async (db) => {
        await syncEndedEventRequests(db);
        const referenceTime = new Date();
        return readAdmin(db, viewer.userId, (tx, current) => listAdminEvents(tx, current, input, referenceTime));
      });
      return { kind: "publication", url, items: data.items, page } as const;
    }
    const input = parseAdminEventRequestQuery(url.apiUrl);
    const { data, page } = await readForScreen(async (db) => {
      await syncEndedEventRequests(db);
      const referenceTime = new Date();
      return readAdmin(db, viewer.userId, (tx, current) => listAdminEventRequests(tx, current, input, referenceTime));
    });
    return { kind: "review", url, status: input.status, items: data.items, page } as const;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { kind: "invalid", message: error.code === "INVALID_CURSOR" ? "一覧の続きを表示できませんでした。"
      : "一覧の条件を確認してください。" } as const;
  }
}

/** 開催日時。管理者だけが見る一覧のため、カレンダーの形の日付を使わず文字で示す（§9.14）。 */
function EventDate({ startsAt, endsAt }: { startsAt: string; endsAt: string | null }) {
  return (
    <span>
      開催 <time dateTime={htmlDateTime(startsAt)}>{formatEventDay(startsAt)} {formatTime(startsAt)}</time>〜
      {endsAt ? <time dateTime={htmlDateTime(endsAt)}>{formatEventEnd({ startsAt, endsAt })}</time> : null}
    </span>
  );
}

/**
 * 審査できない承認待ちのラベル。開催日の修正待ちは「要開催日修正」で分かるため、ほかの理由（自分の申請、公開本体の終了・中止）の
 * ときだけ付ける。
 */
function BlockedBadge({ row, viewerId }: { row: AdminEventRequestRow; viewerId: string }) {
  if (row.request.status !== "pending" || row.canReview) return null;
  if (row.applicant.userId === viewerId) return <StatusBadge tone="neutral">自分の申請・審査不可</StatusBadge>;
  return row.request.needsDateCorrection ? null : <StatusBadge tone="neutral">審査不可</StatusBadge>;
}

/** AD-06 イベントの審査・公開管理の一覧（docs/DESIGN.md §9.14）。形はお知らせの審査（AD-04）と同じ。 */
export default async function AdminEventsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell, access } = await requireAdminScreen("any", listPath, params);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;

  const publication = params.view === "publication";
  const result = await loadList(params, publication, viewer);

  let filter: ReactNode;
  if (publication) {
    const state = selectedOption(params, "publicationState", stateOptions, "all");
    filter = (
      <AdminFilter key={`publication-${state}`} path={listPath} label="公開管理の絞り込み" hidden={{ view: "publication" }}
        summary={state === "all" ? "すべての公開状態" : stateOptions.find(({ value }) => value === state)!.label}
        applied={state !== "all"}
        fields={[{ name: "publicationState", legend: "公開状態", value: state, options: stateOptions }]} />
    );
  } else {
    const status = selectedOption(params, "status", statusOptions, "pending");
    const kind = selectedOption(params, "kind", kindOptions, "all");
    filter = (
      <AdminFilter key={`review-${status}-${kind}`} path={listPath} label="申請の絞り込み"
        summary={`${status === "all" ? "すべての審査状況" : statusOptions.find(({ value }) => value === status)!.label}・${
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
      <AdminHeader label="REVIEW" title="イベントの審査・公開管理" backHref="/admin" backLabel="管理エリアへ" />
      <div className={listStyles.page}>
        <AdminTabs label="イベントの管理メニュー" tabs={[
          { href: listPath, label: "申請審査", current: !publication },
          { href: publicationPath, label: "公開管理", current: publication },
        ]} />
        {filter}
        {result.kind === "invalid" ? (
          <AdminListError message={result.message} firstHref={publication ? publicationPath : listPath} />
        ) : result.kind === "publication" ? (
          <AdminResults heading="イベント" emptyTitle="条件に合うイベントはありません。" pagerLabel="公開管理の一覧のページ"
            url={result.url} page={result.page}>
            {result.items.map(({ event, author, endsAt }) => (
              <AdminRow key={event.id} href={`${listPath}/${event.id}`} title={event.title} badges={<>
                <StatusBadge tone={publicationBadges[event.publicationState].tone}>{publicationBadges[event.publicationState].text}</StatusBadge>
                {event.holdingState ? <HoldingBadge state={event.holdingState} /> : null}
                {event.pendingRequest ? <StatusBadge tone="info">編集申請あり</StatusBadge> : null}
              </>}>
                <span className={listStyles.author}>{author.displayName}（{originLabels[event.originKind]}）</span>
                <EventDate startsAt={event.startsAt} endsAt={endsAt} />
              </AdminRow>
            ))}
          </AdminResults>
        ) : (
          <AdminResults heading={result.status === "all" ? "すべての申請" : `${reviewBadges[result.status].text}の申請`}
            note={result.status === "pending" ? "受付の古い順に表示しています。" : undefined}
            emptyTitle={result.status === "pending" && params.kind !== "new" && params.kind !== "edit"
              ? "承認待ちの申請はありません。" : "条件に合う申請はありません。"}
            pagerLabel="申請の一覧のページ" url={result.url} page={result.page}>
            {result.items.map((row) => (
              <AdminRow key={row.request.id} href={`${listPath}/${row.request.resourceId}?request=${row.request.id}`} title={row.title} badges={<>
                <StatusBadge tone={reviewBadges[row.request.status].tone}>{reviewBadges[row.request.status].text}</StatusBadge>
                <StatusBadge tone="info">{requestKindLabels[row.request.kind]}</StatusBadge>
                {row.request.needsDateCorrection ? <StatusBadge tone="danger">要開催日修正</StatusBadge> : null}
                <BlockedBadge row={row} viewerId={viewer.userId} />
              </>}>
                <span className={listStyles.author}>{row.applicant.displayName}（{originLabels[row.originKind]}）</span>
                <EventDate startsAt={row.startsAt} endsAt={row.endsAt} />
                <span>受付 <NoticeDate value={row.request.submittedAt} detailed /></span>
              </AdminRow>
            ))}
          </AdminResults>
        )}
      </div>
    </AppShell>
  );
}
