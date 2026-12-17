import type { Metadata } from "next";
import Link from "next/link";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import { htmlDateTime } from "@/app/html-date-time";
import detailStyles from "@/app/me/notices/my-notices.module.css";
import listStyles from "@/app/notices/notices.module.css";
import type { ScreenSearchParams } from "@/auth/screen";
import { AdminAccessDenied } from "@/components/app-shell/AdminAccessDenied";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAdminScreen } from "@/components/app-shell/screen";
import { StatusBadge } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import {
  listProfileReviews, loadProfileReview, parseProfileReviewQuery, type ProfileReview,
} from "@/profile/profile-reviews";
import { adminListHref, detailHref, readAdminListUrl } from "../admin-list";
import { AdminDetail, AdminHeader, AdminListError, AdminResults, AdminRow, AdminTabs } from "../admin-parts";
import { formatDateTime, reviewStatusLabels } from "../labels";
import manageStyles from "../manage.module.css";
import reportStyles from "../reports/reports.module.css";
import styles from "../review.module.css";
import { ReviewActions } from "./review-actions";
import { reviewsPath, reviewStatuses, type ReviewStatus } from "./reviews-path";

export const metadata: Metadata = { title: "プロフィール再公開審査" };

const path = "/admin/profile-reviews";
const statusTones = { pending: "warning", approved: "success", rejected: "danger" } as const;
const tabLabels: Record<ReviewStatus, string> = { ...reviewStatusLabels, all: "すべて" };
const optionalFieldLabels = { bio: "自己紹介", occupation: "職種", interests: "関心分野" } as const;
const optionalFieldOrder = ["bio", "occupation", "interests"] as const;

function ReviewBadge({ status }: { status: ProfileReview["status"] }) {
  return <StatusBadge tone={statusTones[status]}>{reviewStatusLabels[status]}</StatusBadge>;
}

/** 選んだ申請。形式の誤り・閲覧できない申請・存在しない申請は、同じ "not_found" にする。 */
async function readReview(
  viewer: Parameters<typeof loadProfileReview>[1], value: ScreenSearchParams[string],
): Promise<ProfileReview | "not_found" | null> {
  if (!value) return null;
  const reviewId = uuid.safeParse(value);
  if (!reviewId.success) return "not_found";
  try {
    return await readForScreen((db) => loadProfileReview(db, viewer, reviewId.data));
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "NOT_FOUND") throw error;
    return "not_found";
  }
}

/** AD-15 プロフィール再公開審査（docs/DESIGN.md §9.19）。申請の一覧と、`?review=` で開く詳細・承認・却下（#8 ⑤）。 */
export default async function ProfileReviewsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell, access } = await requireAdminScreen("any", path, params);
  if (access === "denied") return <AppShell viewer={shell} bleed><AdminAccessDenied /></AppShell>;

  const status: ReviewStatus = reviewStatuses.find((value) => value === params.status) ?? "pending";
  const listParams: ScreenSearchParams = {
    status: params.status || undefined, cursor: params.cursor, prev: params.prev, page: params.page,
  };
  const selected = await readReview(viewer, params.review);
  if (selected && selected !== "not_found") {
    return (
      <AppShell viewer={shell} bleed>
        <ReviewDetail review={selected} backHref={adminListHref(path, listParams, reviewsPath(status))} />
      </AppShell>
    );
  }

  let result;
  let message = "";
  try {
    const url = readAdminListUrl(path, listParams);
    const { data, page } = await readForScreen((db) => listProfileReviews(db, viewer, parseProfileReviewQuery(url.apiUrl)));
    result = { url, page, items: data.items };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    message = error.code === "INVALID_CURSOR"
      ? "一覧の続きを表示できませんでした。最初のページから表示し直してください。" : "一覧の条件を確認してください。";
  }

  return (
    <AppShell viewer={shell} bleed>
      <AdminHeader label="PROFILE REVIEWS" title="プロフィール再公開審査" backHref="/admin" backLabel="管理エリアへ" />
      <div className={listStyles.page}>
        <p className={manageStyles.lead}>非表示のプロフィールについて、本人が修正した内容を確認し、再公開を承認または却下します。</p>
        <AdminTabs label="申請の状態" tabs={reviewStatuses.map((value) => ({
          href: reviewsPath(value), label: tabLabels[value], current: value === status,
        }))} />
        {selected === "not_found" ? <div className={listStyles.error} role="alert"><p>この申請は表示できません。</p></div> : null}
        {!result ? <AdminListError message={message} firstHref={reviewsPath(status)} /> : (
          <AdminResults heading="申請の一覧" note={status === "pending" ? "申請の古い順に表示しています。" : undefined}
            emptyTitle={status === "pending" ? "審査待ちの申請はありません。" : "該当する申請はありません。"}
            pagerLabel="申請の一覧のページ" url={result.url} page={result.page}>
            {result.items.map(({ review, userId, displayName }) => (
              <AdminRow key={review.id} href={detailHref(result.url.hrefs(null).currentHref, "review", review.id)}
                title={displayName} badges={<ReviewBadge status={review.status} />}>
                <span>ID {userId}</span>
                <span>申請日時 <time dateTime={htmlDateTime(review.submittedAt)}>{formatDateTime(review.submittedAt)}</time></span>
              </AdminRow>
            ))}
          </AdminResults>
        )}
      </div>
    </AppShell>
  );
}

/** 申請の詳細。内容は公開予定の項目だけで、本人のみの項目は含まれない。 */
function ReviewDetail({ review, backHref }: { review: ProfileReview; backHref: string }) {
  const fields = review.profileFields;
  return (
    <>
      <AdminHeader label="PROFILE REVIEW" title={`${fields.displayName} の再公開申請`} focusTitle
        badges={<ReviewBadge status={review.status} />} backHref={backHref} backLabel="申請の一覧へ" />
      <AdminDetail sideTitle="審査" side={
        <>
          <dl className={reportStyles.facts}>
            <div><dt>ユーザーID</dt><dd>{review.userId}</dd></div>
            <div><dt>申請日時</dt><dd><time dateTime={htmlDateTime(review.submittedAt)}>{formatDateTime(review.submittedAt)}</time></dd></div>
            {review.decidedAt ? <div><dt>審査日時</dt><dd><time dateTime={htmlDateTime(review.decidedAt)}>{formatDateTime(review.decidedAt)}</time></dd></div> : null}
            {review.status === "rejected" && review.decisionReason
              ? <div><dt>却下の理由</dt><dd>{review.decisionReason}</dd></div> : null}
          </dl>
          <ReviewActions key={review.id} reviewId={review.id} version={review.version} canReview={review.capabilities.canReview} />
          <p className={styles.sideLink}><Link href={`/admin/users/${encodeURIComponent(review.userId)}`}>利用者の管理画面へ</Link></p>
        </>
      }>
        <section className={detailStyles.panel} aria-labelledby="review-fields">
          <h2 id="review-fields" className={detailStyles.panelTitle}>{review.status === "pending" ? "公開される内容" : "申請の内容"}</h2>
          <dl className={reportStyles.facts}>
            <div><dt>公開表示名</dt><dd>{fields.displayName}</dd></div>
            <div><dt>学科</dt><dd>{fields.department ?? "未設定"}</dd></div>
            <div><dt>入学年度</dt><dd>{fields.entryYear ?? "未設定"}</dd></div>
            <div><dt>卒業年度</dt><dd>{fields.graduationYear ?? "未設定"}</dd></div>
            {optionalFieldOrder.map((field) => fields.optionalFields[field]?.value ? (
              <div key={field}><dt>{optionalFieldLabels[field]}</dt><dd>{fields.optionalFields[field].value}</dd></div>
            ) : null)}
          </dl>
          <p className={manageStyles.fieldsNote}>本人が公開範囲を「自分だけ」にした項目は表示されません。</p>
        </section>
      </AdminDetail>
    </>
  );
}
