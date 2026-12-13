import Link from "next/link";
import type { MouseEvent } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons/Icons";
import { buttonClassName } from "./Button";
import { VisuallyHidden } from "./VisuallyHidden";
import { cx } from "./cx";
import styles from "./Pager.module.css";

export type PagerProps = {
  /** ナビゲーションの名前（例：「検索結果のページ」）。 */
  label: string;
  /** 今のページ（1から）。 */
  page: number;
  /** 1ページの件数（API の limit）。 */
  pageSize: number;
  /** 全体の件数（API の totalCount）。 */
  totalCount: number;
  /** 前・次のページのリンク先。端のページでは null。 */
  prevHref: string | null;
  nextHref: string | null;
  /** 最初のページのリンク先。ページ送りの途中で結果が減り、今のページが範囲の外になったときに出す。 */
  firstHref: string;
  /** 今のページが範囲の外になったときの案内。既定は一般的な文言。 */
  changedMessage?: string;
  /** ページを移るとき（結果の見出しへフォーカスを移すなど）。クライアントの部品から渡す。 */
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
  className?: string;
};

/**
 * 一覧のページ送り（docs/DESIGN.md §8.3）。
 * 「全47件中 21〜40件目」と「2 / 3」で今の位置を示し、左右に「前へ」「次へ」を置く。
 * - 端のページでは、その側のボタンを出さずに場所だけ空ける（位置の表示が左右に動かないように）。
 * - 結果が1ページに収まるときは何も表示しない。
 * - ページ送りの途中で結果が減り、今のページが範囲の外になったとき（例：3ページ目で全体が30件に減った）は、
 *   位置の表示とボタンの代わりに、案内と「最初のページを表示」だけを出す。
 * - 読み上げでは、ボタンに移る先の範囲（例：「前へ（1〜20件目）」）を、今の位置に「3ページ中2ページ目」を添える。
 * 一覧の取得はカーソル方式（API-DEC-06）のまま。何ページ目かと前のページのカーソルは画面側で URL に持つ。
 */
export function Pager({
  label, page, pageSize, totalCount, prevHref, nextHref, firstHref, changedMessage, onNavigate, className,
}: PagerProps) {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  if (page > 1 && (page - 1) * pageSize >= totalCount) {
    return (
      <nav className={cx(styles.pager, className)} aria-label={label}>
        <p className={styles.changed}>
          {changedMessage ?? "一覧が変わったため、このページに表示できるものはありません。最初のページから確認してください。"}
        </p>
        <Link className={buttonClassName({ variant: "secondary" })} href={firstHref} onClick={onNavigate}>
          最初のページを表示
        </Link>
      </nav>
    );
  }
  if (totalPages <= 1 && !prevHref && !nextHref) return null;
  const range = (target: number) => `${(target - 1) * pageSize + 1}〜${Math.min(target * pageSize, totalCount)}件目`;

  return (
    <nav className={cx(styles.pager, className)} aria-label={label}>
      <p className={styles.range}>全{totalCount}件中 {range(page)}</p>
      <div className={styles.controls}>
        {prevHref ? (
          <Link className={buttonClassName({ variant: "secondary", className: styles.step })} href={prevHref} rel="prev" onClick={onNavigate}>
            <ChevronLeftIcon size={18} />
            前へ<VisuallyHidden>（{range(page - 1)}）</VisuallyHidden>
          </Link>
        ) : (
          <span />
        )}
        <p className={styles.position}>
          <span aria-hidden="true">{page} / {totalPages}</span>
          <VisuallyHidden>{totalPages}ページ中{page}ページ目</VisuallyHidden>
        </p>
        {nextHref ? (
          <Link
            className={buttonClassName({ variant: "secondary", className: cx(styles.step, styles.next) })}
            href={nextHref}
            rel="next"
            onClick={onNavigate}
          >
            次へ<VisuallyHidden>（{range(page + 1)}）</VisuallyHidden>
            <ChevronRightIcon size={18} />
          </Link>
        ) : (
          <span />
        )}
      </div>
    </nav>
  );
}
