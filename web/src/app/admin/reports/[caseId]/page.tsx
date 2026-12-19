import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { uuid } from "@/api/request";
import { ApiError, type PageInfo } from "@/api/response";
import { htmlDateTime } from "@/app/html-date-time";
import detailStyles from "@/app/me/notices/my-notices.module.css";
import type { AccessReader, Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { loadComment, readChannel } from "@/channels/reads";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { RestrictedMarkdown } from "@/components/markdown/RestrictedMarkdown";
import { readForScreen } from "@/db/screen-read";
import { loadQuestion } from "@/qa/questions";
import { loadResponse } from "@/qa/responses";
import {
  listAssigneeCandidates, listCaseActions, listCaseEvidence, listCaseReports, loadCase, loadCaseEvidence, readCases,
} from "@/reports/case-reads";
import { casePriorityLabels, caseStatusLabels, reportReasonLabels, reportTargetLabels } from "@/reports/labels";
import { VisibilityAction } from "../../../questions/[questionId]/visibility-action";
import { StatusBadge } from "@/components/ui";
import { AdminDetail, AdminHeader } from "../../admin-parts";
import styles from "../../admin.module.css";
import { baseRoleLabels, formatDateTime } from "../../labels";
import { CaseBadges } from "../case-badges";
import reportStyles from "../reports.module.css";
import { CaseOperations } from "./case-operations";

export const metadata: Metadata = { title: "通報案件の詳細" };

const actionLabels: Record<string, string> = {
  case_closed: "案件を完了", case_updated: "状態・優先度を変更", assignee_changed: "担当者を変更", note_added: "メモを追加",
  handoff_started: "引継ぎ待ちに移行", handoff_resolved: "担当者を再割当", school_only_applied: "学校専用に変更",
  profile_hidden: "プロフィールを非表示", qa_hidden: "投稿を非表示", qa_restored: "投稿を復元",
  channel_hidden: "チャンネル・コメントを非表示", channel_restored: "チャンネル・コメントを復元",
  account_suspended: "アカウントを停止", account_resumed: "アカウントの停止を解除",
};
const handoffLabels = {
  manager_profile_hidden: "担当者のプロフィールが非表示", manager_suspended: "担当者が停止中", manager_role_revoked: "担当者の管理権限を解除",
  target_deleted: "対象の投稿を削除", subject_became_app_manager: "対象者にアプリ管理権限を付与",
};

/** 案件から非表示・復元できる対象の種類の、ボタンとダイアログでの名前（docs/DESIGN.md §9.15）。 */
const postKinds = { question: "質問", response: "投稿", channel: "チャンネル", channel_comment: "コメント" } as const;

/** 措置の可否と「対象を開く」のリンクに使う、閲覧者から見た対象の投稿。投稿でない対象と、閲覧者が取得できない対象は null。 */
async function loadPost(reader: AccessReader, viewer: Viewer, target: Awaited<ReturnType<typeof loadCase>>["target"]) {
  if (target.sourceState === "deleted") return null;
  switch (target.type) {
    case "question": {
      const post = await loadQuestion(reader, viewer, target.id);
      return { type: target.type, path: `/questions/${target.id}`, version: post.version, capabilities: post.capabilities };
    }
    case "response": {
      const post = await loadResponse(reader, viewer, target.id);
      return {
        type: target.type, path: `/questions/${post.questionId}#response-${post.id}`,
        version: post.version, capabilities: post.capabilities,
      };
    }
    case "channel": {
      const post = await readChannel(reader, viewer, target.id);
      return { type: target.type, path: `/channels/${target.id}`, version: post.version, capabilities: post.capabilities };
    }
    case "channel_comment":
      try {
        const post = await loadComment(reader, viewer, target.id);
        return {
          type: target.type, path: `/channels/${post.channelId}?comment=${post.id}`,
          version: post.version, capabilities: post.capabilities,
        };
      } catch (error) {
        // 親のチャンネルが非表示で、閲覧者がその中身を見られない（作成者がアプリ管理者）場合。案件そのものは閲覧・対応できる。
        if (error instanceof ApiError && error.code === "NOT_FOUND") return null;
        throw error;
      }
    default:
      return null;
  }
}

type History = Awaited<ReturnType<typeof listCaseActions>>["data"]["items"][number];
type CursorField = "reportsCursor" | "actionsCursor" | "evidenceCursor" | "candidatesCursor";
const sections: Record<CursorField, string> = {
  reportsCursor: "reports", actionsCursor: "actions", evidenceCursor: "evidence", candidatesCursor: "case-operations",
};

function historyDetails({ beforeState: before, afterState: after }: History) {
  if (!after) return [];
  const fields = [];
  if (after.status && after.status !== before?.status) fields.push(`対応状態 ${caseStatusLabels[after.status]}`);
  if (after.priority && after.priority !== before?.priority) fields.push(`優先度 ${casePriorityLabels[after.priority]}`);
  if (after.assigneeId !== undefined && after.assigneeId !== before?.assigneeId) fields.push(`担当者 ${after.assigneeId ?? "未割当"}`);
  if (after.trigger) fields.push(handoffLabels[after.trigger]);
  return fields;
}

function EvidenceContent({ evidence }: { evidence: Awaited<ReturnType<typeof loadCaseEvidence>> }) {
  const content = evidence.content;
  if (evidence.targetType === "question" || evidence.targetType === "response") {
    return (
      <>
        {typeof content.title === "string" ? <h4 className={reportStyles.itemTitle}>{content.title}</h4> : null}
        {typeof content.authorLabel === "string" ? <p className={styles.meta}>{content.authorLabel}</p> : null}
        {typeof content.bodyMarkdown === "string" ? <RestrictedMarkdown source={content.bodyMarkdown} headingLevel={3} /> : null}
      </>
    );
  }

  if (evidence.targetType === "channel" || evidence.targetType === "channel_comment") {
    const writer = typeof content.writerLabel === "string" ? content.writerLabel : "表示名非公開";
    const items = evidence.targetType === "channel"
      ? [["チャンネル名", content.name], ["説明", content.description], ["作成者", writer]]
      : [["書き手", writer], ["本文", content.body]];
    return <EvidenceFacts items={items} />;
  }

  const fields = content.fields && typeof content.fields === "object" ? content.fields as Record<string, unknown> : content;
  const role = content.baseRole === "student" || content.baseRole === "alumni" || content.baseRole === "staff"
    ? baseRoleLabels[content.baseRole] : null;
  const values = [
    ["利用者ID", content.userId], ["表示名", fields.displayName], ["所属", role], ["学科", fields.department],
    ["入学年度", fields.entryYear], ["卒業年度", fields.graduationYear], ["卒業予定", content.isGraduating === true ? "はい" : null],
  ];
  const options = fields.optionalFields;
  if (options && typeof options === "object") {
    for (const [key, label] of [["bio", "自己紹介"], ["occupation", "職種"], ["interests", "関心分野"]]) {
      const entry = (options as Record<string, { visibility?: string; value?: unknown }>)[key];
      if (entry?.visibility === "members") values.push([label, entry.value]);
    }
  }
  return <EvidenceFacts items={values} />;
}

function EvidenceFacts({ items }: { items: unknown[][] }) {
  return <dl className={reportStyles.facts}>{items.map(([label, value]) => typeof label === "string" &&
    (typeof value === "string" || typeof value === "number") ? (
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
    ) : null)}</dl>;
}

export default async function ReportCasePage({ params, searchParams }: {
  params: Promise<{ caseId: string }>; searchParams: Promise<ScreenSearchParams>;
}) {
  const [{ caseId: rawId }, query] = await Promise.all([params, searchParams]);
  const id = uuid.safeParse(rawId);
  const path = `/admin/reports/${encodeURIComponent(rawId)}`;
  const { viewer, shell, access } = await requireAdminScreen("any", path, query);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  if (!id.success) notFound();
  const caseId = id.data;

  const view = new URLSearchParams();
  for (const name of [...Object.keys(sections), "tab", "evidenceId"]) {
    if (typeof query[name] === "string") view.set(name, query[name]);
  }
  const itemQuery = (field: CursorField) => ({ limit: 20, cursor: view.get(field) ?? undefined });
  let result;
  try {
    result = await readForScreen((db) => readCases(db, viewer.userId, async (reader, current) => {
      const reportCase = await loadCase(reader, current, caseId);
      const reports = await listCaseReports(reader, current, caseId, itemQuery("reportsCursor"));
      const actions = await listCaseActions(reader, current, caseId, itemQuery("actionsCursor"));
      const candidates = reportCase.capabilities.canAssign
        ? await listAssigneeCandidates(reader, current, caseId, itemQuery("candidatesCursor")) : null;
      const evidence = reportCase.capabilities.canViewEvidence
        ? await listCaseEvidence(reader, current, caseId, itemQuery("evidenceCursor")) : null;
      const evidenceId = uuid.safeParse(view.get("evidenceId"));
      let snapshot = null;
      if (evidence && evidenceId.success) {
        try {
          snapshot = await loadCaseEvidence(reader, current, caseId, evidenceId.data);
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== "NOT_FOUND") throw error;
        }
      }
      const post = await loadPost(reader, current, reportCase.target);
      return { reportCase, reports, actions, evidence, snapshot, candidates, post };
    }));
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === "NOT_FOUND") notFound();
    if (error.code === "FORBIDDEN") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
    if (error.code !== "INVALID_CURSOR") throw error;
    return <AppShell viewer={shell}><div className={styles.formError} role="alert">
      <p>一覧の続きを表示できませんでした。</p><Link href={path}>案件の詳細に戻る</Link>
    </div></AppShell>;
  }

  function href(changes: Record<string, string | null>, section: string) {
    const next = new URLSearchParams(view);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return `${path}${next.size ? `?${next}` : ""}#${section}`;
  }

  function navigation(field: CursorField, page: PageInfo, label: string): ReactNode {
    if (!view.has(field) && !page.nextCursor) return null;
    return <nav className={styles.links} aria-label={`${label}のページ送り`}>
      {view.has(field) ? <Link href={href({ [field]: null }, sections[field])}>最初のページ</Link> : null}
      {page.nextCursor ? <Link href={href({ [field]: page.nextCursor }, sections[field])}>次のページ</Link> : null}
    </nav>;
  }

  const { reportCase, reports, actions, evidence, snapshot, candidates, post } = result;
  const { target } = reportCase;
  const targetPath = post ? post.path
    : target.type === "profile" || target.type === "account" ? `/users/${encodeURIComponent(target.id)}` : null;
  const canUseMeasure = reportCase.capabilities.canUpdate && post && (post.capabilities.canHide || post.capabilities.canRestore);
  const listPath = view.get("tab") === "handoff" && viewer.roles.schoolManager ? "/admin/reports?tab=handoff" : "/admin/reports";
  const targetLinks = (
    <>
      {targetPath ? <Link className={styles.itemLink} href={targetPath}>対象を開く</Link> : null}
      {reportCase.capabilities.canUpdate ? (
        <Link className={styles.itemLink} href={`/admin/users/${encodeURIComponent(target.subjectUserId)}?sourceCaseId=${caseId}`}>
          対象者の管理を開く
        </Link>
      ) : null}
    </>
  );

  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="REPORT" title={`${reportTargetLabels[target.type]}への通報`} backHref={listPath} backLabel="通報案件一覧へ"
        badges={<CaseBadges status={reportCase.status} priority={reportCase.priority} handoffPending={reportCase.handoffPending} schoolOnly={reportCase.schoolOnly} />} />
      <AdminDetail sideTitle="案件の対応" sideHeadingId="case-operations" side={
        <CaseOperations reportCase={reportCase} candidates={candidates?.data.items ?? []}>
          {candidates ? navigation("candidatesCursor", candidates.page, "担当候補") : null}
        </CaseOperations>
      }>
        <section className={detailStyles.panel} aria-labelledby="case-overview">
          <h2 id="case-overview" className={detailStyles.panelTitle}>案件概要</h2>
          <dl className={reportStyles.facts}>
            <div><dt>対象</dt><dd>{reportTargetLabels[target.type]}{target.label ? `・${target.label}` : ""}
              {target.sourceState !== "public" ? <> <StatusBadge tone="warning">{target.sourceState === "deleted" ? "削除済み" : "非表示"}</StatusBadge></> : null}
            </dd></div>
            <div><dt>対象者ID</dt><dd>{target.subjectUserId}</dd></div>
            {reportCase.anonymousWriter ? <div><dt>匿名の書き手</dt><dd>
              {`匿名#${reportCase.anonymousWriter.alias} → ${reportCase.anonymousWriter.author.displayName}（${reportCase.anonymousWriter.author.userId}）`}
              <span className={reportStyles.anonymousNote}>利用者には書き手を表示していません。</span>
            </dd></div> : null}
            <div><dt>優先度</dt><dd>{casePriorityLabels[reportCase.priority]}</dd></div>
            <div><dt>担当者</dt><dd>{reportCase.assignee ? `${reportCase.assignee.displayName}（${reportCase.assignee.userId}）` : "未割当"}</dd></div>
            <div><dt>受付日時</dt><dd><time dateTime={htmlDateTime(reportCase.createdAt)}>{formatDateTime(reportCase.createdAt)}</time></dd></div>
            {reportCase.closedAt ? <div><dt>終了日時</dt><dd><time dateTime={htmlDateTime(reportCase.closedAt)}>{formatDateTime(reportCase.closedAt)}</time></dd></div> : null}
          </dl>
          <div className={reportStyles.targetActions}>
            {canUseMeasure && post.version !== null ? (
              <VisibilityAction target={post.type} id={target.id} kind={postKinds[post.type]}
                version={post.version} visibility={post.capabilities.canHide ? "hidden" : "public"} sourceCaseId={caseId}>
                {targetLinks}
              </VisibilityAction>
            ) : targetLinks}
          </div>
        </section>
        <section className={detailStyles.panel} aria-labelledby="reports">
          <h2 id="reports" className={detailStyles.panelTitle}>通報明細<span className={styles.count}>{reports.page.totalCount}件</span></h2>
          {reports.data.items.length ? <ul className={reportStyles.items}>{reports.data.items.map((item) => (
            <li className={reportStyles.caseRow} key={item.id}>
              <h3 className={reportStyles.itemTitle}>{reportReasonLabels[item.reason]}</h3>
              <p className={styles.meta}>{item.reporter.displayName}（{item.reporter.userId}） · <time dateTime={htmlDateTime(item.createdAt)}>{formatDateTime(item.createdAt)}</time></p>
              <p className={reportStyles.itemText}>{item.detailRedacted ? "詳細は学校管理者が確認できます。" : item.detail ?? "詳細なし"}</p>
            </li>
          ))}</ul> : <p className={reportStyles.empty}>通報明細はありません。</p>}
          {navigation("reportsCursor", reports.page, "通報明細")}
        </section>
        <section className={detailStyles.panel} aria-labelledby="actions">
          <h2 id="actions" className={detailStyles.panelTitle}>対応履歴<span className={styles.count}>{actions.page.totalCount}件</span></h2>
          {actions.data.items.length ? <ul className={reportStyles.items}>{actions.data.items.map((item) => (
            <HistoryItem key={item.id} item={item} />
          ))}</ul> : <p className={reportStyles.empty}>対応履歴はありません。</p>}
          {navigation("actionsCursor", actions.page, "対応履歴")}
        </section>
        {evidence ? <section className={detailStyles.panel} aria-labelledby="evidence">
          <h2 id="evidence" className={detailStyles.panelTitle}>保全済みの証拠<span className={styles.count}>{evidence.page.totalCount}件</span></h2>
          {evidence.data.items.length ? <ul className={reportStyles.items}>{evidence.data.items.map((item) => (
            <li className={reportStyles.caseRow} key={item.id}>
              <Link className={styles.itemLink} aria-current={snapshot?.id === item.id ? "true" : undefined}
                href={href({ evidenceId: item.id }, "evidence-content")}>取得日時 <time dateTime={htmlDateTime(item.capturedAt)}>{formatDateTime(item.capturedAt)}</time> の証拠</Link>
              {item.retentionExpiresAt ? <p className={styles.meta}>閲覧期限 <time dateTime={htmlDateTime(item.retentionExpiresAt)}>{formatDateTime(item.retentionExpiresAt)}</time></p> : null}
            </li>
          ))}</ul> : <p className={reportStyles.empty}>閲覧できる証拠はありません。</p>}
          {navigation("evidenceCursor", evidence.page, "証拠")}
          {view.has("evidenceId") ? <div className={reportStyles.evidence} id="evidence-content">
            {snapshot ? <><h3 className={reportStyles.itemTitle}>証拠の内容</h3><EvidenceContent evidence={snapshot} /></>
              : <p className={styles.text}>この証拠は表示できません。</p>}
          </div> : null}
        </section> : null}
      </AdminDetail>
    </AppShell>
  );
}

function HistoryItem({ item }: { item: History }) {
  const changes = historyDetails(item);
  return <li className={reportStyles.caseRow}>
    <h3 className={reportStyles.itemTitle}>{actionLabels[item.actionType] ?? "案件の変更"}</h3>
    <p className={styles.meta}>{item.actor?.displayName ?? "システム"} · <time dateTime={htmlDateTime(item.createdAt)}>{formatDateTime(item.createdAt)}</time></p>
    {changes.length ? <p>{changes.join(" · ")}</p> : null}
    {item.noteRedacted ? <p className={styles.meta}>メモは学校管理者が確認できます。</p>
      : item.note ? <p className={reportStyles.itemText}>{item.note}</p> : null}
  </li>;
}
