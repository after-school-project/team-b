import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { uuid } from "@/api/request";
import { ApiError, type PageInfo } from "@/api/response";
import type { Viewer } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { deletedNoticeRetentionDays } from "@/auth/visibility";
import { cursorPageHrefs, cursorParamNames, readCursorPosition } from "@/app/cursor-pages";
import { NoticeSectionNav } from "@/app/notices/components";
import { NoticeForm } from "@/app/notices/notice-forms";
import { myNoticeHref, noticeListPosition, withNoticeQuery } from "@/app/notices/notice-links";
import { ResultsFocus } from "@/app/results-focus";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon, PlusIcon } from "@/components/icons/Icons";
import { buttonClassName, PageHeader, StatusBadge } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { readForScreen } from "@/db/screen-read";
import {
  listMyNoticeRequests, loadMyNotice, loadMyNoticeRequest, parseMyNoticeQuery, parseRequestQuery, searchMyNotices,
  type ManagedNoticeListItem,
} from "@/notices/notices";
import formStyles from "@/app/questions/question-form.module.css";
import listStyles from "@/app/notices/notices.module.css";
import { MyNoticeFilter } from "./my-notice-filter";
import {
  ManagedNoticeBadges, ManagedNoticeMain, MyNoticeResults, myNoticeResultsId, NoticeRequestDetail, NoticeRequestHistory,
  requestKindLabels, reviewLabels,
} from "./my-notice-parts";
import styles from "./my-notices.module.css";

export const metadata: Metadata = { title: "自分のお知らせ" };

/** 一覧の条件（絞り込みとページの位置）の名前。 */
const listParamNames = ["state", "sort", ...cursorParamNames];

function invalidParameters(params: ScreenSearchParams, allowed: readonly string[]) {
  return Object.entries(params).some(([key, value]) => !allowed.includes(key) || Array.isArray(value));
}

function readOwned<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
}

function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className={styles.back} href={href}><ArrowLeftIcon size={18} />{children}</Link>;
}

/** 結果を出せないときの案内の ID。絞り込み・ページ送りの後のフォーカス先。 */
const resultErrorId = "my-notice-results-error";

/**
 * NO-04 自分のお知らせの一覧（docs/DESIGN.md §9.11）。状態・並び順の絞り込みと、ページ送り。
 * 一覧の取得はカーソル方式のまま、何ページ目かと前のページのカーソルを URL に持つ（`cursor-pages`）。
 */
async function NoticeList({ viewer, params, position }: {
  viewer: Viewer; params: ScreenSearchParams; position: URLSearchParams;
}) {
  const { position: page, malformed } = readCursorPosition(params, { legacyCursorOnly: true });
  const filters = new URLSearchParams();
  for (const key of ["state", "sort"] as const) {
    const value = position.get(key);
    if (value) filters.set(key, value);
  }
  let items: ManagedNoticeListItem[] = [];
  let pageInfo: PageInfo = { limit: 20, totalCount: 0, nextCursor: null, hasMore: false };
  let invalid = malformed || invalidParameters(params, listParamNames) ? "一覧条件を確認してください。" : null;
  if (!invalid) {
    try {
      const query = new URLSearchParams(filters);
      if (page.cursor) query.set("cursor", page.cursor);
      const result = await readForScreen((db) => searchMyNotices(db, viewer, parseMyNoticeQuery(new URL(withNoticeQuery("http://app/me/notices", query)))));
      items = result.data.items;
      pageInfo = result.page;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      invalid = error.code === "INVALID_CURSOR" ? "一覧の続きを表示できませんでした。" : "一覧条件を確認してください。";
    }
  }
  const hrefs = cursorPageHrefs("/me/notices", filters, page, invalid ? null : pageInfo.nextCursor, { legacyCursorOnly: true });
  const canCreate = viewer.profileState === "public" && viewer.baseRole !== "student";
  return (
    <>
      <PageHeader label="MY NEWS" title="自分のお知らせ"
        actions={canCreate ? (
          <Link className={buttonClassName({ pill: true })}
            href={withNoticeQuery("/notices/new", new URLSearchParams({ from: "mine", ...Object.fromEntries(position) }))}>
            <PlusIcon size={18} />
            お知らせを作成
          </Link>
        ) : null} />
      <div className={listStyles.page}>
        <NoticeSectionNav current="mine" />
        <MyNoticeFilter key={hrefs.firstHref} state={position.get("state") ?? "all"} sort={position.get("sort") ?? "created_desc"} />
        {invalid ? (
          <div id={resultErrorId} className={listStyles.error} role="alert" tabIndex={-1}>
            <p>{invalid}</p>
            <Link href="/me/notices">一覧を開き直す</Link>
          </div>
        ) : (
          <MyNoticeResults items={items} page={pageInfo} position={position} pageNumber={page.page}
            firstPageHref={hrefs.firstHref} prevPageHref={hrefs.prevHref} nextPageHref={hrefs.nextHref} />
        )}
      </div>
      {/* サーバーで描画するたびに作り直し、絞り込み・ページ送りの後なら結果の見出しなどへフォーカスを移す。 */}
      <ResultsFocus key={crypto.randomUUID()} targetId={invalid ? resultErrorId : myNoticeResultsId} />
    </>
  );
}

/** NO-04 お知らせ詳細・NO-05 申請詳細・再申請（NO-03）。一覧の位置を URL に持ち、戻るリンクで同じ位置へ戻す。 */
async function NoticeDetails({ viewer, params, position }: {
  viewer: Viewer; params: ScreenSearchParams; position: URLSearchParams;
}) {
  if (invalidParameters(params, ["notice", "request", "requestCursor", "action", ...listParamNames])) notFound();
  const noticeId = uuid.safeParse(params.notice);
  if (!noticeId.success || (params.action && params.action !== "resubmit") || (params.action && !params.request)) notFound();

  const id = noticeId.data;
  const notice = await readOwned(() => readForScreen((db) => loadMyNotice(db, viewer, id)));
  const listHref = myNoticeHref({}, position);
  const requestCursor = typeof params.requestCursor === "string" ? params.requestCursor : undefined;
  const detailHref = myNoticeHref({ noticeId: id, requestCursor }, position);
  const title = (notice.deletedContent ?? notice.publicContent)?.title ?? "お知らせ";

  if (params.request !== undefined) {
    const requestId = uuid.safeParse(params.request);
    if (!requestId.success) notFound();
    const request = await readOwned(() => readForScreen((db) => loadMyNoticeRequest(db, viewer, requestId.data)));
    if (request.resourceId !== id) notFound();

    const requestOptions = { noticeId: id, requestId: request.id, requestCursor };
    const requestHref = myNoticeHref(requestOptions, position);
    if (params.action === "resubmit") {
      return (
        <>
          <PageHeader compact label="RESUBMIT" title="修正して再申請" back={<BackLink href={requestHref}>申請詳細へ</BackLink>} />
          <div className={formStyles.page}>
            {request.capabilities.canResubmit ? (
              <NoticeForm key={request.id} mode="resubmit" submission="review" requestId={request.id} noticeId={id}
                requestKind={request.kind} hidden={notice.publicationState === "hidden"}
                initialContent={request.content} expectedVersion={request.version} cancelHref={requestHref}
                listSearch={position.toString()} />
            ) : (
              <div className={formStyles.restricted}>
                <p>再申請できません</p>
                <Link href={requestHref}>申請詳細へ戻る</Link>
              </div>
            )}
          </div>
        </>
      );
    }
    return (
      <>
        <PageHeader label="REQUEST" title={requestKindLabels[request.kind]}
          description={<span className={styles.headerBadges}>
            <StatusBadge tone={reviewLabels[request.status].tone}>{reviewLabels[request.status].text}</StatusBadge>
          </span>}
          back={<BackLink href={detailHref}>お知らせ詳細へ</BackLink>} />
        <div className={styles.page}>
          <NoticeRequestDetail request={request} resubmitHref={myNoticeHref({ ...requestOptions, resubmit: true }, position)} />
        </div>
      </>
    );
  }

  const history = await readOwned(() => readForScreen((db) => {
    const query = new URL("http://app/requests");
    if (requestCursor) query.searchParams.set("cursor", requestCursor);
    return listMyNoticeRequests(db, viewer, id, parseRequestQuery(query));
  })).catch((error: unknown) => {
    if (error instanceof ApiError && (error.code === "INVALID_CURSOR" || error.code === "BAD_REQUEST")) return null;
    throw error;
  });
  const nextCursor = history?.page.nextCursor;
  return (
    <>
      <PageHeader label="MY NEWS" title={title}
        description={<ManagedNoticeBadges notice={notice} />}
        back={<BackLink href={listHref}>自分のお知らせへ</BackLink>}
        actions={<>
          <a className={cx(buttonClassName({ variant: "secondary" }), styles.historyJump)} href="#notice-history">申請履歴へ</a>
          {notice.publicationState === "public" ? (
            <Link className={buttonClassName({ variant: "secondary" })} href={`/notices/${notice.id}`}>公開版を見る</Link>
          ) : null}
          {notice.capabilities.canEdit ? (
            <Link className={buttonClassName({})} href={withNoticeQuery(`/me/notices/${id}/edit`, position)}>編集する</Link>
          ) : null}
        </>} />
      <div className={styles.page}>
        <div className={styles.detailGrid}>
          <ManagedNoticeMain notice={notice} title={title} retentionDays={deletedNoticeRetentionDays} />
          <NoticeRequestHistory noticeId={id} items={history?.data.items ?? []} historyError={!history}
            position={position} requestCursor={requestCursor}
            firstPageHref={requestCursor ? myNoticeHref({ noticeId: id }, position) : undefined}
            nextPageHref={nextCursor ? myNoticeHref({ noticeId: id, requestCursor: nextCursor }, position) : null} />
        </div>
      </div>
    </>
  );
}

/**
 * 自分のお知らせ（/me/notices）。1つのページを URL の値で切り替える。
 * - NO-04 一覧（notice なし）、NO-04 お知らせ詳細（notice）、NO-05 申請詳細（notice・request）、再申請（action=resubmit）。
 */
export default async function MyNoticesPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell } = await requireAppScreen("/me/notices", params);
  const position = noticeListPosition(params);
  return (
    <AppShell viewer={shell} bleed>
      {params.notice === undefined && params.request === undefined && params.action === undefined
        ? <NoticeList viewer={viewer} params={params} position={position} />
        : <NoticeDetails viewer={viewer} params={params} position={position} />}
    </AppShell>
  );
}
