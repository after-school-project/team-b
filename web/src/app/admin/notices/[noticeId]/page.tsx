import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import myStyles from "@/app/me/notices/my-notices.module.css";
import { NoticeDate } from "@/app/notices/components";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { loadAdminNoticeRequest, loadAdminNoticeScreen } from "@/notices/admin";
import { NOTICE_CATEGORY } from "@/notices/category";
import type { ManagedContent, ReviewRequest } from "@/notices/notices";
import { AdminDetail, AdminHeader } from "../../admin-parts";
import { ContentAction } from "../../content-action";
import styles from "../../review.module.css";
import { originLabels, publicationBadges, requestKindLabels, reviewBadges } from "../labels";

export const metadata: Metadata = { title: "お知らせの管理詳細" };

/** 申請詳細（AD-05。docs/DESIGN.md §9.13）。左に申請した内容、右に審査。 */
function Review({ request, own, hidden }: { request: ReviewRequest; own: boolean; hidden: boolean }) {
  const pending = request.status === "pending";
  return (
    <>
      <AdminHeader label="REVIEW" title={requestKindLabels[request.kind]} backHref="/admin/notices" backLabel="審査一覧へ" badges={<>
        <StatusBadge tone={reviewBadges[request.status].tone}>{reviewBadges[request.status].text}</StatusBadge>
        {/* 申請ができるのは卒業生の投稿だけ（学校公式は審査なしで公開する）。 */}
        <StatusBadge tone="info">{originLabels.alumni}</StatusBadge>
      </>} />
      <AdminDetail sideTitle="審査" side={<>
        <dl className={myStyles.summaryList}>
          <div><dt>申請者</dt><dd>{request.applicant.displayName}</dd></div>
          <div><dt>申請日時</dt><dd><NoticeDate value={request.submittedAt} detailed /></dd></div>
          {request.decidedAt ? <div><dt>審査日時</dt><dd><NoticeDate value={request.decidedAt} detailed /></dd></div> : null}
          {request.decisionReason ? (
            <div><dt>却下の理由</dt><dd className={myStyles.preserveLines}>{request.decisionReason}</dd></div>
          ) : null}
        </dl>
        <ContentAction key={request.id} target="notice" id={request.id} version={request.version}
          action={request.capabilities.canReview ? "review" : null}>
          {pending && !request.capabilities.canReview ? (
            <p className={styles.blocked}>{own
              ? "自分の申請は審査できません。ほかの管理者の審査を待ってください。" : "この申請は審査できません。"}</p>
          ) : null}
        </ContentAction>
        {request.status === "approved" ? (
          <p className={styles.sideLink}><Link href={`/admin/notices/${request.resourceId}`}>公開管理の詳細へ</Link></p>
        ) : null}
      </>}>
        {pending && request.kind === "edit" ? (
          <p className={myStyles.note}>{hidden
            // 編集を承認しても、強制非表示は解除されない（NO-27）。
            ? "編集申請です。承認すると本文はこの内容に置き換わりますが、強制非表示は続き、公開状態に戻すまで公開されません。"
            : "編集申請です。承認すると、公開中のお知らせがこの内容に置き換わります。承認するまで公開中の内容は変わりません。"}</p>
        ) : null}
        <article className={myStyles.panel} aria-labelledby="request-title">
          <header className={myStyles.panelHeader}>
            <p className={myStyles.panelEyebrow}>{request.kind === "edit" ? "変更後の内容" : "申請した内容"}</p>
            <h2 id="request-title" className={myStyles.requestTitle}>{request.content.title}</h2>
            <p className={myStyles.panelMeta}>カテゴリー {NOTICE_CATEGORY.name}</p>
          </header>
          <div className={myStyles.body}>{request.content.body}</div>
        </article>
      </AdminDetail>
    </>
  );
}

/** 公開管理の詳細（AD-05）。左に本文、右に公開管理（強制非表示・復元）。削除済みは学校管理者だけが開ける。 */
function Publication({ notice, firstPublishedAt }: { notice: ManagedContent; firstPublishedAt: string | null }) {
  const content = notice.publicContent ?? notice.deletedContent;
  if (!content) return null;
  const deleted = notice.publicationState === "deleted";
  const action = notice.capabilities.canHide ? "hidden" : notice.capabilities.canRestore ? "public" : null;
  return (
    <>
      <AdminHeader label="NEWS" title={content.title} backHref="/admin/notices?view=publication" backLabel="公開管理一覧へ" badges={<>
        <StatusBadge tone={publicationBadges[notice.publicationState].tone}>{publicationBadges[notice.publicationState].text}</StatusBadge>
        <StatusBadge tone="info">{originLabels[notice.originKind]}</StatusBadge>
      </>} />
      <AdminDetail sideTitle="公開管理" side={<>
        <dl className={myStyles.summaryList}>
          <div><dt>投稿者</dt><dd>{notice.author.displayName}</dd></div>
          {firstPublishedAt ? <div><dt>初回公開日時</dt><dd><NoticeDate value={firstPublishedAt} detailed /></dd></div> : null}
          {notice.deletedAt ? <div><dt>削除日時</dt><dd><NoticeDate value={notice.deletedAt} detailed /></dd></div> : null}
          {notice.retentionExpiresAt ? (
            <div><dt>閲覧期限</dt><dd><NoticeDate value={notice.retentionExpiresAt} detailed /></dd></div>
          ) : null}
        </dl>
        <ContentAction key={notice.id} target="notice" id={notice.id} version={notice.version} action={action}>
          {deleted ? <p className={styles.blocked}>削除済みのお知らせは復元できません。</p>
            : !action ? <p className={styles.blocked}>学校公式のお知らせの公開状態は、学校管理者だけが変更できます。</p> : null}
        </ContentAction>
      </>}>
        {notice.pendingRequest ? (
          <p className={myStyles.note}>
            承認待ちの編集申請があります。{" "}
            <Link href={`/admin/notices/${notice.id}?request=${notice.pendingRequest.id}`}>承認待ちの編集申請へ</Link>
          </p>
        ) : null}
        <section className={myStyles.panel} aria-labelledby="managed-body">
          <header className={myStyles.panelHeader}>
            <h2 id="managed-body" className={myStyles.panelTitle}>
              {deleted ? "削除済みの本文" : notice.publicationState === "hidden" ? "強制非表示中の本文" : "公開中の本文"}
            </h2>
            <p className={myStyles.panelMeta}>カテゴリー {NOTICE_CATEGORY.name}</p>
          </header>
          <div className={myStyles.body}>{content.body}</div>
        </section>
      </AdminDetail>
    </>
  );
}

/** 対象が見つからないか、閲覧できないときは404。 */
function orNotFound(error: unknown): never {
  if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
  throw error;
}

export default async function AdminNoticePage({ params, searchParams }: {
  params: Promise<{ noticeId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const [{ noticeId }, query] = await Promise.all([params, searchParams]);
  const { viewer, shell, access } = await requireAdminScreen("any", `/admin/notices/${noticeId}`, query);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;
  if (!uuid.safeParse(noticeId).success) notFound();

  if (query.request === undefined) {
    const detail = await readForScreen((db) => loadAdminNoticeScreen(db, viewer, noticeId)).catch(orNotFound);
    return <AppShell viewer={shell} bleed><Publication {...detail} /></AppShell>;
  }
  const requestId = uuid.safeParse(query.request);
  if (!requestId.success) notFound();
  const request = await readForScreen((db) => loadAdminNoticeRequest(db, viewer, requestId.data, noticeId)).catch(orNotFound);
  // 承認待ちの編集申請では、承認した後の見え方を案内するため、今の公開状態も読む。
  const managed = request.status === "pending" && request.kind === "edit"
    ? await readForScreen((db) => loadAdminNoticeScreen(db, viewer, noticeId)).catch((error: unknown) => {
      if (error instanceof ApiError && error.code === "NOT_FOUND") return null;
      throw error;
    }) : null;
  return (
    <AppShell viewer={shell} bleed>
      <Review request={request} own={request.applicant.userId === viewer.userId}
        hidden={managed?.notice.publicationState === "hidden"} />
    </AppShell>
  );
}
