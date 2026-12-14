import Link from "next/link";
import type { PageInfo } from "@/api/response";
import { ResultsPager } from "@/app/results-focus";
import { ChevronRightIcon } from "@/components/icons/Icons";
import { Avatar, StatusBadge } from "@/components/ui";
import type { PublicProfile } from "@/profile/public-profile";
import styles from "./page.module.css";

/** 結果の見出しの ID。検索・ページ送りの後のフォーカス先。 */
export const alumniResultsId = "alumni-results";

const baseRoleLabels: Record<PublicProfile["baseRole"], string> = { student: "在校生", alumni: "卒業生", staff: "学校職員" };

type AlumniResultsProps = {
  items: PublicProfile[];
  page: PageInfo;
  /** 今のページ（1から）。ページ送りを入れる前の URL（`cursor` だけ）では分からないため null。 */
  pageNumber: number | null;
  /** 検索条件を保ったまま最初のページ・前後のページを表示するURL。端のページでは null。 */
  firstPageHref: string;
  prevPageHref: string | null;
  nextPageHref: string | null;
};

/**
 * 卒業生検索の結果（GE-04。docs/DESIGN.md §8.3・§9.8）。件数・人のカード（幅768px以上は2列）・ページ送り。
 * ページ送りの途中で掲載の取り消しや非表示があると、該当者が残っていても続きのページが空になる。
 * この場合は「いません」と表示せず、ページ送りの代わりに案内と「最初のページを表示」を出す（`Pager`）。
 */
export function AlumniResults({ items, page, pageNumber, firstPageHref, prevPageHref, nextPageHref }: AlumniResultsProps) {
  // 2ページ目以降が空になったときは、該当者が残っていればページ送りの案内だけを出す（いなくなったときは0件の案内も出す）。
  const emptyAfterFirst = items.length === 0 && pageNumber !== 1 && page.totalCount > 0;
  return (
    <section className={styles.results} aria-labelledby={alumniResultsId}>
      <h2 id={alumniResultsId} className={styles.resultsTitle} tabIndex={-1}>
        検索結果 <span className={styles.count}>{page.totalCount}</span>件
      </h2>
      {items.length === 0 ? (
        emptyAfterFirst ? null : (
          <div className={styles.empty}>
            <h3 className={styles.emptyTitle}>条件に合う卒業生・卒業予定者はいません。</h3>
            <p className={styles.emptyText}>キーワードや年度を変えて検索してください。</p>
          </div>
        )
      ) : (
        <ul className={styles.cards}>
          {items.map((profile) => (
            <li key={profile.userId} className={styles.card}>
              <span className={styles.avatar}>
                <Avatar name={profile.fields.displayName} />
              </span>
              <p className={styles.badges}>
                <StatusBadge tone="info">{baseRoleLabels[profile.baseRole]}</StatusBadge>
                {profile.isGraduating ? <StatusBadge tone="info">卒業予定</StatusBadge> : null}
              </p>
              <h3 className={styles.name}>
                <Link className={styles.nameLink} href={`/users/${encodeURIComponent(profile.userId)}`}>
                  {profile.fields.displayName}
                </Link>
              </h3>
              <div className={styles.details}>
                {profile.fields.optionalFields.occupation?.value ? (
                  <p className={styles.occupation}>{profile.fields.optionalFields.occupation.value}</p>
                ) : null}
                <p className={styles.meta}>
                  {[profile.fields.department, profile.fields.graduationYear ? `${profile.fields.graduationYear}年度卒業` : null]
                    .filter(Boolean).join("・") || "学科・年度の登録なし"}
                </p>
              </div>
              <ChevronRightIcon className={styles.chevron} size={20} />
            </li>
          ))}
        </ul>
      )}
      <ResultsPager
        label="検索結果のページ"
        page={pageNumber}
        pageSize={page.limit}
        totalCount={page.totalCount}
        itemCount={items.length}
        prevHref={prevPageHref}
        nextHref={nextPageHref}
        firstHref={firstPageHref}
        changedMessage={emptyAfterFirst
          ? "検索結果が変わったため、この続きに表示できる人はいません。最初のページから確認してください。"
          : undefined}
      />
    </section>
  );
}
