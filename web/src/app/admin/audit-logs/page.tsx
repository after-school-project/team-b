import type { Metadata } from "next";
import Link from "next/link";
import { listAuditLogs, loadAuditLog, parseAuditLogs, type AuditLog } from "@/admin/audit-logs";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import { htmlDateTime } from "@/app/html-date-time";
import detailStyles from "@/app/me/notices/my-notices.module.css";
import listStyles from "@/app/notices/notices.module.css";
import { readAdmin } from "@/auth/admin";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { StatusBadge } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { readForScreen } from "@/db/screen-read";
import { adminListHref, detailHref, readAdminListUrl } from "../admin-list";
import { AdminHeader, AdminListError, AdminResults, AdminRow } from "../admin-parts";
import { formatDateTime } from "../labels";
import manageStyles from "../manage.module.css";
import reportStyles from "../reports/reports.module.css";

export const metadata: Metadata = { title: "監査ログ" };
const path = "/admin/audit-logs";
const actions: Record<string, string> = {
  "account.issued": "アカウントを発行",
  "account.password_reset": "パスワードを再発行",
  "account.password_setup": "設定用リンクからパスワードを設定",
  "account.password_changed": "パスワードを変更",
  "passkey.registered": "パスキーを登録",
  "passkey.deleted": "パスキーを削除",
  "account.suspended": "アカウントを停止",
  "account.resumed": "アカウントの停止を解除",
  "app_manager.assigned": "アプリ管理者権限を付与",
  "app_manager.revoked": "アプリ管理者権限を解除",
  "profile.hidden": "プロフィールを非表示",
  "profile_review.approved": "プロフィールの再公開を承認",
  "profile_review.rejected": "プロフィールの再公開を却下",
  "notice.hidden": "お知らせを非表示",
  "notice.restored": "お知らせを復元",
  "event.hidden": "イベントを非表示",
  "event.restored": "イベントを復元",
  "question.hidden": "質問を非表示",
  "question.restored": "質問を復元",
  "response.hidden": "投稿を非表示",
  "response.restored": "投稿を復元",
  "channel.hidden": "チャンネルを非表示",
  "channel.restored": "チャンネルを復元",
  "channel_comment.hidden": "チャンネルのコメントを非表示",
  "channel_comment.restored": "チャンネルのコメントを復元",
  "graduation.graduated": "卒業区分を更新",
  "graduation.corrected": "卒業区分を修正",
  "report_case.closed": "通報案件の対応を完了",
  "report_case.status_changed": "通報案件の状態を変更",
};

const stateLabels: Record<string, string> = {
  accountStatus: "アカウント", appManager: "アプリ管理者権限", version: "版番号",
  profileState: "プロフィール", publicationState: "公開状態", baseRole: "所属", isGraduating: "卒業予定",
  batchId: "一括処理ID", status: "状態", priority: "優先度", assigneeId: "担当者ID", handoffPending: "引継ぎ待ち",
};
const valueLabels: Record<string, string> = {
  active: "利用中", suspended: "停止中", public: "公開中", hidden: "非表示", pending: "審査待ち",
  approved: "承認済み", rejected: "却下", student: "在校生", alumni: "卒業生", unhandled: "未対応",
  in_progress: "対応中", closed: "対応済み", unset: "未設定", normal: "通常", high: "高",
};
const targets: Record<string, string> = {
  user: "利用者", profile_review: "プロフィール審査", notice: "お知らせ", event: "イベント",
  question: "質問", response: "投稿", channel: "チャンネル", channel_comment: "チャンネルのコメント", report_case: "通報案件",
};

function label(labels: Record<string, string>, key: string) {
  return Object.hasOwn(labels, key) ? labels[key] : key;
}

function State({ title, value }: { title: string; value: AuditLog["beforeState"] }) {
  return (
    <div>
      <h3 className={manageStyles.opTitle}>{title}</h3>
      {!value || Object.keys(value).length === 0 ? <p className={reportStyles.empty}>変更項目なし</p> : (
        <dl className={cx(reportStyles.facts, manageStyles.stateFacts)}>{Object.entries(value).map(([key, item]) => (
          <div key={key}><dt>{label(stateLabels, key)}</dt>
            <dd>{typeof item === "boolean" ? (item ? "あり" : "なし") : item === null ? "未設定" : label(valueLabels, String(item))}</dd>
          </div>
        ))}</dl>
      )}
    </div>
  );
}

function actorName(log: Pick<AuditLog, "systemAction" | "actor">) {
  return log.systemAction ? "システム" : log.actor ? `${log.actor.displayName}（${log.actor.userId}）` : "不明";
}

/** 対象の種別と、自動の記録の「システム」のラベル。 */
function AuditBadges({ log }: { log: Pick<AuditLog, "systemAction" | "target"> }) {
  return (
    <>
      <StatusBadge tone="neutral">{label(targets, log.target.type)}</StatusBadge>
      {log.systemAction ? <StatusBadge tone="info">システム</StatusBadge> : null}
    </>
  );
}

/** AD-14 監査ログ（docs/DESIGN.md §9.18）。学校管理者だけ。一覧と、`?logId=` で開く閲覧だけの詳細。 */
export default async function AuditLogsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell, access } = await requireAdminScreen("school", path, params);
  const denied = <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  if (access === "denied") return denied;

  const { logId, ...listParams } = params;
  /** `logId` の履歴。存在しない・表示できないときは null、一覧を表示するときは undefined。 */
  let selected: AuditLog | null | undefined;
  let result;
  try {
    if (Array.isArray(logId)) throw new ApiError("BAD_REQUEST");
    if (logId !== undefined) {
      const id = uuid.safeParse(logId);
      selected = await readForScreen((db) => readAdmin(db, viewer.userId, async (reader, current) => {
        if (!id.success) return null;
        try {
          return await loadAuditLog(reader, current, id.data);
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== "NOT_FOUND") throw error;
          return null;
        }
      }, "school"));
    } else {
      const url = readAdminListUrl(path, listParams);
      const query = parseAuditLogs(url.apiUrl);
      const { data, page } = await readForScreen((db) =>
        readAdmin(db, viewer.userId, (reader, current) => listAuditLogs(reader, current, query), "school"));
      result = { url, page, items: data.items };
    }
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === "FORBIDDEN") return denied;
    if (error.code !== "BAD_REQUEST" && error.code !== "INVALID_CURSOR") throw error;
  }

  if (selected !== undefined) {
    return <AppShell viewer={shell} bleed><AuditLogDetail log={selected} backHref={adminListHref(path, listParams)} /></AppShell>;
  }
  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="AUDIT LOGS" title="監査ログ" backHref="/admin" backLabel="管理エリアへ" />
      <div className={listStyles.page}>
        {!result ? (
          <AdminListError message="監査ログのページを表示できませんでした。" firstHref={path} linkLabel="最初のページ" />
        ) : (
          <AdminResults heading="操作履歴" note="新しい順に表示しています。" emptyTitle="表示できる操作履歴はありません。"
            pagerLabel="監査ログのページ" url={result.url} page={result.page}>
            {result.items.map((log) => {
              const action = label(actions, log.actionType);
              const createdAt = formatDateTime(log.createdAt);
              return (
                // 同じ操作が続いても選び分けられるよう、リンクの名前に日時を添える。
                <AdminRow key={log.id} href={detailHref(result.url.hrefs(null).currentHref, "logId", log.id)}
                  title={action} linkLabel={`${action} ${createdAt}`} badges={<AuditBadges log={log} />}>
                  <span><time dateTime={htmlDateTime(log.createdAt)}>{createdAt}</time></span>
                  <span>操作者 {actorName(log)}</span>
                  <span>対象 {log.target.id}</span>
                </AdminRow>
              );
            })}
          </AdminResults>
        )}
      </div>
    </AppShell>
  );
}

/** 1件の操作の詳細。`log` が null のときは、存在しない・表示できない履歴。 */
function AuditLogDetail({ log, backHref }: { log: AuditLog | null; backHref: string }) {
  return (
    <>
      <AdminHeader label="AUDIT LOG" title={log ? label(actions, log.actionType) : "操作の詳細"} focusTitle
        badges={log ? <AuditBadges log={log} /> : undefined} backHref={backHref} backLabel="監査ログへ" />
      <div className={detailStyles.page}>
        {log ? (
          <div className={manageStyles.single}>
            <section className={detailStyles.panel} aria-labelledby="audit-detail">
              <h2 id="audit-detail" className={detailStyles.panelTitle}>操作の詳細</h2>
              <dl className={reportStyles.facts}>
                <div><dt>操作</dt><dd>{label(actions, log.actionType)}</dd></div>
                <div><dt>日時</dt><dd><time dateTime={htmlDateTime(log.createdAt)}>{formatDateTime(log.createdAt)}</time></dd></div>
                <div><dt>操作者</dt><dd>{actorName(log)}</dd></div>
                <div><dt>対象</dt><dd>{label(targets, log.target.type)} {log.target.id}</dd></div>
                {log.publicReason ? <div><dt>公開理由</dt><dd>{log.publicReason}</dd></div> : null}
              </dl>
            </section>
            <section className={detailStyles.panel} aria-labelledby="audit-states">
              <h2 id="audit-states" className={detailStyles.panelTitle}>変更の内容</h2>
              <div className={manageStyles.states}>
                <State title="変更前" value={log.beforeState} />
                <State title="変更後" value={log.afterState} />
              </div>
            </section>
          </div>
        ) : (
          <div className={listStyles.error} role="alert">
            <p>この操作履歴は表示できません。</p>
            <Link href={backHref}>監査ログへ</Link>
          </div>
        )}
      </div>
    </>
  );
}
