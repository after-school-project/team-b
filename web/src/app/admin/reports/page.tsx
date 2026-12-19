import type { Metadata } from "next";
import Link from "next/link";
import { ApiError } from "@/api/response";
import { htmlDateTime } from "@/app/html-date-time";
import listStyles from "@/app/notices/notices.module.css";
import { ResultsFocus } from "@/app/results-focus";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { readForScreen } from "@/db/screen-read";
import { listCases, parseCaseList, readCases } from "@/reports/case-reads";
import { casePriorities, casePriorityLabels, caseStatuses, caseStatusLabels, reportTargetLabels, reportTargetTypes } from "@/reports/labels";
import { Field, FieldLabel, StatusBadge, TextInput } from "@/components/ui";
import { AdminFilter } from "../admin-filter";
import { selectedOption } from "../admin-list";
import { AdminHeader, AdminListError, AdminRow, AdminTabs } from "../admin-parts";
import styles from "../admin.module.css";
import { formatDateTime } from "../labels";
import layout from "../review.module.css";
import { CaseBadges } from "./case-badges";
import reportStyles from "./reports.module.css";

export const metadata: Metadata = { title: "通報案件" };
const path = "/admin/reports";
const handoffPath = `${path}?tab=handoff`;
const resultsId = "case-results";
const priorityOptions = [
  { value: "", label: "すべて" },
  ...casePriorities.map((value) => ({ value, label: casePriorityLabels[value] })),
];
const targetOptions = [
  { value: "", label: "すべて" },
  ...reportTargetTypes.map((value) => ({ value, label: reportTargetLabels[value] })),
];

export default async function ReportCasesPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const handoffs = params.tab === "handoff";
  const scope = handoffs ? "school" : "any";
  const { viewer, shell, access } = await requireAdminScreen(scope, path, params);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;

  const filters = new URLSearchParams();
  let result;
  try {
    if (params.tab !== undefined && !handoffs) throw new ApiError("BAD_REQUEST");
    for (const [name, value] of Object.entries(params)) {
      if (Array.isArray(value)) throw new ApiError("BAD_REQUEST");
      if (name !== "tab" && value) filters.set(name, value);
    }
    const query = parseCaseList(new URL(`http://app${path}?${filters}`), handoffs);
    result = await readForScreen((db) => readCases(db, viewer.userId,
      (reader, current) => listCases(reader, current, query, handoffs), scope));
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === "FORBIDDEN") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  }

  const tabPath = handoffs ? handoffPath : path;
  function pageLink(cursor?: string) {
    const query = new URLSearchParams(filters);
    if (handoffs) query.set("tab", "handoff");
    if (cursor) query.set("cursor", cursor);
    else query.delete("cursor");
    return query.size ? `${path}?${query}` : path;
  }

  const statusOptions = [
    ...caseStatuses.filter((status) => !handoffs || status !== "closed")
      .map((value) => ({ value, label: caseStatusLabels[value] })),
    { value: "all", label: "すべて" },
  ];
  const defaultStatus = handoffs ? "all" : "unhandled";
  const status = selectedOption(params, "status", statusOptions, defaultStatus);
  const priority = selectedOption(params, "priority", priorityOptions, "");
  const targetType = selectedOption(params, "targetType", targetOptions, "");
  const assigneeId = !handoffs && typeof params.assigneeId === "string" ? params.assigneeId : "";
  const summary = [
    status === "all" ? "すべての対応状態" : statusOptions.find((option) => option.value === status)?.label,
    priority ? `優先度 ${priorityOptions.find((option) => option.value === priority)?.label}` : "すべての優先度",
    targetType ? targetOptions.find((option) => option.value === targetType)?.label : "すべての対象",
    assigneeId ? `担当 ${assigneeId}` : null,
  ].filter(Boolean).join("・");

  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="REPORTS" title="通報案件" backHref="/admin" backLabel="管理エリアへ" />
      <div className={listStyles.page}>
        {viewer.roles.schoolManager ? (
          <AdminTabs label="通報案件の表示範囲" tabs={[
            { href: path, label: "案件一覧", current: !handoffs },
            { href: handoffPath, label: "引継ぎ待ち", current: handoffs },
          ]} />
        ) : null}
        <AdminFilter key={`${tabPath}:${status}:${priority}:${targetType}:${assigneeId}`} path={path} label="通報案件の絞り込み"
          hidden={handoffs ? { tab: "handoff" } : undefined} summary={<span className={reportStyles.filterSummary}>{summary}</span>}
          applied={status !== defaultStatus || Boolean(priority || targetType || assigneeId)} fields={[
            { name: "status", legend: "対応状態", value: status, options: statusOptions },
            { name: "priority", legend: "優先度", value: priority, options: priorityOptions },
            { name: "targetType", legend: "対象種別", value: targetType, options: targetOptions },
          ]}>
          {!handoffs ? (
            <Field className={reportStyles.assigneeFilter}>
              <FieldLabel htmlFor="assignee-id">担当者の利用者ID</FieldLabel>
              <TextInput id="assignee-id" name="assigneeId" defaultValue={assigneeId} autoComplete="off" />
            </Field>
          ) : null}
        </AdminFilter>
        {!result ? (
          <AdminListError message="一覧の条件を確認してください。" firstHref={tabPath} linkLabel="条件を解除する" />
        ) : (
          <section className={listStyles.results} aria-labelledby={resultsId}>
            <h2 id={resultsId} className={listStyles.resultsTitle} tabIndex={-1}>
              {handoffs ? "引継ぎ待ち案件" : "案件"} <span className={listStyles.count}>{result.page.totalCount}</span>件
            </h2>
            {result.data.items.length > 0 ? (
              <>
                {handoffs ? <p className={layout.listNote}>受付の古い順に表示しています。</p> : null}
                <ul className={listStyles.list}>
                  {result.data.items.map((item) => {
                    const date = handoffs ? item.createdAt : item.updatedAt;
                    const targetTypeLabel = reportTargetLabels[item.target.type];
                    const deleted = item.target.sourceState === "deleted";
                    const inChannel = item.target.type === "channel" || item.target.type === "channel_comment";
                    // チャンネル・コメントは、匿名の書き手の利用者IDを一覧に出さないよう、IDの代わりに状態を示す（docs/DESIGN.md §9.15）。
                    // 公開中で名前がないのは、書き手のプロフィールが非表示のとき。
                    const title = item.target.label ?? (deleted ? "削除済み" : !inChannel ? item.target.subjectUserId
                      : item.target.sourceState === "hidden" ? "非表示" : "表示名非公開");
                    return (
                      <AdminRow key={item.id} href={`${path}/${item.id}${handoffs ? "?tab=handoff" : ""}`} title={title}
                        linkLabel={deleted || (inChannel && !item.target.label) ? `${title}の${targetTypeLabel}` : undefined} badges={<>
                        <CaseBadges status={item.status} priority={item.priority} handoffPending={item.handoffPending} schoolOnly={item.schoolOnly} />
                        <StatusBadge tone="neutral">{targetTypeLabel}</StatusBadge>
                      </>}>
                        <span>通報 {item.reportCount}件</span>
                        {item.priority !== "high" ? <span>優先度 {casePriorityLabels[item.priority]}</span> : null}
                        <span>担当 {item.assignee?.displayName ?? "未割当"}</span>
                        <span>{handoffs ? "受付" : "更新"} <time dateTime={htmlDateTime(date)}>{formatDateTime(date)}</time></span>
                      </AdminRow>
                    );
                  })}
                </ul>
              </>
            ) : <div className={listStyles.empty}><h3 className={listStyles.emptyTitle}>条件に一致する案件はありません。</h3></div>}
            {filters.has("cursor") || result.page.nextCursor ? (
              <nav className={styles.links} aria-label="案件一覧のページ送り">
                {filters.has("cursor") ? <Link href={pageLink()}>最初のページ</Link> : null}
                {result.page.nextCursor ? <Link href={pageLink(result.page.nextCursor)}>次のページ</Link> : null}
              </nav>
            ) : null}
            <ResultsFocus key={crypto.randomUUID()} targetId={resultsId} />
          </section>
        )}
      </div>
    </AppShell>
  );
}
