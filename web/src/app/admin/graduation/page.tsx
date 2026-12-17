import type { Metadata } from "next";
import Link from "next/link";
import {
  listGraduationCandidates, listGraduationChanges, loadCorrectionCandidate, parseGraduationCandidateQuery,
  parseGraduationChangeQuery, type GraduationCandidate,
} from "@/admin/graduation";
import { userId as userIdSchema } from "@/api/request";
import { ApiError, type PageInfo } from "@/api/response";
import { htmlDateTime } from "@/app/html-date-time";
import detailStyles from "@/app/me/notices/my-notices.module.css";
import listStyles from "@/app/notices/notices.module.css";
import { ResultsFocus, ResultsPager } from "@/app/results-focus";
import type { Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import admin from "../admin.module.css";
import { adminListHref, detailHref, readAdminListUrl, type AdminListUrl } from "../admin-list";
import { AdminDetail, AdminHeader, AdminListError, AdminResults, AdminRow, AdminTabs, resultsId } from "../admin-parts";
import { formatDateTime } from "../labels";
import manageStyles from "../manage.module.css";
import reportStyles from "../reports/reports.module.css";
import { candidateFilterErrors, candidateFilterNames, type CandidateFilterValues } from "./candidate-filters";
import { CandidateSearchForm } from "./candidate-search-form";
import { CorrectionPanel } from "./correction-panel";
import { GraduatePanel } from "./graduate-panel";
import { candidateErrorId, graduationModeLabels, graduationModes, graduationPath, type GraduationMode } from "./graduation-path";
import { candidateMeta, nameLabel, stateLabel } from "./labels";

export const metadata: Metadata = { title: "卒業区分の変更" };

const path = "/admin/graduation";
/** 一括変更の候補を一度に表示する人数（API の上限）。 */
const candidatePageSize = "50";
const invalidConditions = "一覧の条件を確認してください。";

type Params = { values: Record<string, string>; malformed: boolean };
type ViewProps = { viewer: Viewer; params: Params };

/** 画面のクエリーから値を取り出す。空欄は指定なし、同名の複数指定は形式の誤りとして扱う。 */
function readParams(searchParams: ScreenSearchParams): Params {
  const values: Record<string, string> = {};
  let malformed = false;
  for (const name of ["mode", "cursor", "prev", "page", "user", "userId", "batchId", ...candidateFilterNames]) {
    const raw = searchParams[name];
    if (Array.isArray(raw)) malformed = true;
    else if (raw !== undefined && raw.trim() !== "") values[name] = raw;
  }
  return { values, malformed };
}

type Loaded<T> = { kind: "ok"; url: AdminListUrl; items: T[]; page: PageInfo } | { kind: "invalid"; message: string };

/** 一覧を読む。`listParams` は一覧の URL の値（絞り込みとページの位置）で、詳細を選ぶ値は含めない。 */
async function load<T>(
  params: Params, listParams: ScreenSearchParams,
  read: (db: Parameters<Parameters<typeof readForScreen>[0]>[0], url: URL) => Promise<{ data: { items: T[] }; page: PageInfo }>,
): Promise<Loaded<T>> {
  if (params.malformed) return { kind: "invalid", message: invalidConditions };
  try {
    const url = readAdminListUrl(path, listParams);
    const { data, page } = await readForScreen((db) => read(db, url.apiUrl));
    return { kind: "ok", url, items: data.items, page };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return {
      kind: "invalid",
      message: error.code === "INVALID_CURSOR"
        ? "一覧の続きを表示できませんでした。最初のページから表示し直してください。" : invalidConditions,
    };
  }
}

function pick(params: Params, names: readonly string[]): Record<string, string | undefined> {
  return Object.fromEntries(names.map((name) => [name, params.values[name]]));
}

const pageNames = ["cursor", "prev", "page"];

/** 修正が必要な欄があるとき、検索の後のフォーカスを件数の案内へ移す。 */
function SearchErrorFocus() {
  return <ResultsFocus key={crypto.randomUUID()} targetId={candidateErrorId} />;
}

/** 一括変更：卒業予定の在校生を探して選ぶ。 */
async function GraduateView({ viewer, params }: ViewProps) {
  const values: CandidateFilterValues = pick(params, candidateFilterNames);
  const invalidFields = candidateFilterErrors(values);
  const hasErrors = Object.keys(invalidFields).length > 0;
  const result = hasErrors ? null : await load(params, { ...values, mode: "graduate", limit: candidatePageSize }, (db, url) =>
    listGraduationCandidates(db, viewer, parseGraduationCandidateQuery(url)));
  const firstPage = graduationPath("graduate", values);
  return (
    <>
      <CandidateSearchForm key={firstPage} mode="graduate" values={values} errors={invalidFields} />
      {hasErrors ? <SearchErrorFocus /> : null}
      {result?.kind === "invalid" ? <AdminListError message={result.message} firstHref={path} /> : null}
      {result?.kind === "ok" ? (
        <>
          <GraduatePanel
            key={firstPage}
            titleId={resultsId}
            items={result.items}
            nextCursor={result.page.nextCursor}
            totalCount={result.page.totalCount}
            apiQuery={result.url.apiUrl.searchParams.toString()}
          />
          <ResultsFocus key={crypto.randomUUID()} targetId={resultsId} />
        </>
      ) : null}
    </>
  );
}

/** 修正の一覧：在校生・卒業生から1人を選ぶ。`unavailable` は、URL で選んだ利用者を修正できないとき。 */
async function CorrectionView({ viewer, params, unavailable }: ViewProps & { unavailable: boolean }) {
  const values: CandidateFilterValues = pick(params, candidateFilterNames);
  const invalidFields = candidateFilterErrors(values);
  const hasErrors = Object.keys(invalidFields).length > 0;
  const result = hasErrors ? null : await load(params, { mode: "correction", ...values, ...pick(params, pageNames) }, (db, url) =>
    listGraduationCandidates(db, viewer, parseGraduationCandidateQuery(url)));
  const firstPage = graduationPath("correction", values);
  return (
    <>
      <CandidateSearchForm key={firstPage} mode="correction" values={values} errors={invalidFields} />
      {hasErrors ? <SearchErrorFocus /> : null}
      {unavailable ? <div className={listStyles.error} role="alert"><p>この利用者の区分は修正できません。</p></div> : null}
      {result?.kind === "invalid" ? <AdminListError message={result.message} firstHref={firstPage} /> : null}
      {result?.kind === "ok" ? (
        <AdminResults heading="在校生・卒業生" unit="人" emptyTitle="条件に合う在校生・卒業生はいません。" pagerLabel="在校生・卒業生の一覧のページ"
          url={result.url} page={result.page}>
          {result.items.map((item) => (
            <AdminRow key={item.userId} href={detailHref(result.url.hrefs(null).currentHref, "user", item.userId)}
              title={nameLabel(item.displayName)}
              linkLabel={item.displayName === null ? `${nameLabel(null)}（ID：${item.userId}）` : undefined}
              badges={<StatusBadge tone="info">{stateLabel(item)}</StatusBadge>}>
              <span>{candidateMeta(item)}</span>
            </AdminRow>
          ))}
        </AdminResults>
      ) : null}
    </>
  );
}

/** 修正の詳細：選んだ利用者の区分を指定する。一覧とは別の画面として開く。 */
function CorrectionDetail({ candidate, params }: { candidate: GraduationCandidate; params: Params }) {
  const backHref = adminListHref(path,
    { mode: "correction", ...pick(params, [...candidateFilterNames, ...pageNames]) }, graduationPath("correction"));
  return (
    <>
      <AdminHeader label="GRADUATION" title={`${nameLabel(candidate.displayName)} の区分の修正`} focusTitle
        badges={<StatusBadge tone="info">{stateLabel(candidate)}</StatusBadge>}
        backHref={backHref} backLabel="区分の修正の一覧へ" />
      <AdminDetail sideTitle="区分の修正" side={<CorrectionPanel key={candidate.userId} candidate={candidate} />}>
        <section className={detailStyles.panel} aria-labelledby="correction-summary">
          <h2 id="correction-summary" className={detailStyles.panelTitle}>利用者の情報</h2>
          <dl className={reportStyles.facts}>
            <div><dt>ユーザーID</dt><dd>{candidate.userId}</dd></div>
            <div><dt>現在の区分</dt><dd>{stateLabel(candidate)}</dd></div>
            <div><dt>学科</dt><dd>{candidate.department ?? "未設定"}</dd></div>
            <div><dt>入学年度</dt><dd>{candidate.entryYear ?? "未設定"}</dd></div>
            <div><dt>卒業年度</dt><dd>{candidate.graduationYear ?? "未設定"}</dd></div>
          </dl>
          <div className={reportStyles.targetActions}>
            <Link className={admin.itemLink} href={graduationPath("history", { userId: candidate.userId })}>この利用者の変更履歴</Link>
          </div>
        </section>
      </AdminDetail>
    </>
  );
}

/** 変更履歴：変更前後・実行者・日時を新しい順に表示する。 */
async function HistoryView({ viewer, params }: ViewProps) {
  const { userId, batchId } = params.values;
  const result = await load(params, { mode: "history", ...pick(params, ["userId", "batchId", ...pageNames]) }, (db, url) => {
    const query = new URL(url);
    query.searchParams.delete("mode");
    return listGraduationChanges(db, viewer, parseGraduationChangeQuery(query));
  });
  if (result.kind === "invalid") return <AdminListError message={result.message} firstHref={graduationPath("history")} />;
  const { items, page, url } = result;
  const { firstHref, prevHref, nextHref } = url.hrefs(page.nextCursor);
  return (
    <section className={detailStyles.panel} aria-labelledby={resultsId}>
      <h2 id={resultsId} className={detailStyles.panelTitle} tabIndex={-1}>
        変更の一覧<span className={admin.count}>{page.totalCount}件</span>
      </h2>
      {userId || batchId ? (
        <p className={reportStyles.empty}>
          {batchId ? "1回の操作の変更だけを表示しています。" : "1人の利用者の変更だけを表示しています。"}{" "}
          <Link href={graduationPath("history")}>すべての履歴を表示する</Link>
        </p>
      ) : null}
      {items.length > 0 ? (
        <ul className={reportStyles.items}>
          {items.map(({ change, displayName }) => (
            <li key={change.id} className={reportStyles.caseRow}>
              <p>
                <StatusBadge tone={change.changeKind === "graduation" ? "info" : "warning"}>
                  {change.changeKind === "graduation" ? "一括変更" : "修正"}
                </StatusBadge>
              </p>
              <h3 className={reportStyles.itemTitle}>
                <Link href={graduationPath("history", { userId: change.userId })}>{nameLabel(displayName)}</Link>（ID：{change.userId}）
              </h3>
              <p className={manageStyles.change}>{stateLabel(change.before)} → {stateLabel(change.after)}</p>
              <p className={admin.meta}>
                <time dateTime={htmlDateTime(change.createdAt)}>{formatDateTime(change.createdAt)}</time>・実行者：{change.actor.displayName}
              </p>
              <p className={manageStyles.inlineLinks}>
                {batchId ? null : <Link href={graduationPath("history", { batchId: change.batchId })}>同じ操作の変更を表示</Link>}
                <Link href={graduationPath("correction", { user: change.userId })}>この利用者の区分を修正</Link>
              </p>
            </li>
          ))}
        </ul>
      ) : url.page === 1 ? <p className={reportStyles.empty}>変更履歴はありません。</p> : null}
      <ResultsPager label="変更履歴のページ" page={url.page} pageSize={page.limit} totalCount={page.totalCount} itemCount={items.length}
        prevHref={prevHref} nextHref={nextHref} firstHref={firstHref} />
      <ResultsFocus key={crypto.randomUUID()} targetId={resultsId} />
    </section>
  );
}

/** URL で選んだ利用者。修正の対象外・存在しない利用者は null。 */
async function readCandidate(user: string): Promise<GraduationCandidate | null> {
  if (!userIdSchema.safeParse(user).success) return null;
  try {
    return await readForScreen((db) => loadCorrectionCandidate(db, user));
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "NOT_FOUND") throw error;
    return null;
  }
}

/** AD-13 卒業区分一括変更・修正（docs/DESIGN.md §9.17）。学校管理者だけが利用する（#8 ⑥）。 */
export default async function GraduationPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const resolved = await searchParams;
  const { viewer, shell, access } = await requireAdminScreen("school", path, resolved);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;

  const params = readParams(resolved);
  const mode: GraduationMode = graduationModes.find((value) => value === params.values.mode) ?? "graduate";
  const user = mode === "correction" ? params.values.user : undefined;
  const candidate = user ? await readCandidate(user) : null;
  if (candidate) return <AppShell viewer={shell} bleed><CorrectionDetail candidate={candidate} params={params} /></AppShell>;

  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="GRADUATION" title="卒業区分の変更" backHref="/admin" backLabel="管理エリアへ" />
      <div className={listStyles.page}>
        <p className={manageStyles.lead}>卒業予定の在校生を卒業生へ変更し、誤った変更を修正します。変更は履歴に残ります。</p>
        <AdminTabs label="卒業区分の操作" className={manageStyles.modeNav} tabs={graduationModes.map((value) => ({
          href: graduationPath(value), label: graduationModeLabels[value], current: value === mode,
        }))} />
        {/* 機能ごとに別の部品として描画し、切り替えたときに前の入力・選択を残さない。 */}
        {mode === "graduate" ? <GraduateView viewer={viewer} params={params} /> : null}
        {mode === "correction" ? <CorrectionView viewer={viewer} params={params} unavailable={Boolean(user)} /> : null}
        {mode === "history" ? <HistoryView viewer={viewer} params={params} /> : null}
      </div>
    </AppShell>
  );
}
