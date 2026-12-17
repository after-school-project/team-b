export const reviewStatuses = ["pending", "approved", "rejected", "all"] as const;
export type ReviewStatus = (typeof reviewStatuses)[number];

/** AD-15 の一覧の URL。既定の審査待ちは省く。申請の詳細は `?review=[reviewId]` で表す（`detailHref`）。 */
export function reviewsPath(status: ReviewStatus): string {
  return `/admin/profile-reviews${status === "pending" ? "" : `?status=${status}`}`;
}
