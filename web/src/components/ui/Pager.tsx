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
  /** 今のページ（1から）。ページ送りを入れる前の URL から開いて何ページ目か分からないときは null。 */
  page: number | null;
  /** 1ページの件数（API の limit）。 */
  pageSize: number;
  /** 全体の件数（API の totalCount）。 */
  totalCount: number;
  /** このページで実際に取得した件数（API の items の数）。 */
  itemCount: number;
  /**
   * 前・次のページのリンク先。端のページでは null。2ページ目以降で前のページのリンク先が分からないとき
   * （URL に残す前のページのカーソルの数に上限があるため）は null とし、代わりに「最初のページへ」を出す。
   */
  prevHref: string | null;
  nextHref: string | null;
  /**
   * 最初のページのリンク先。結果が変わり、取得した件数・次のページの有無が全体の件数と合わないときと、
   * 2ページ目以降で前のページのリンク先がないときに出す。
   */
  firstHref: string;
  /** ページ送りの途中で結果が変わったときの案内。既定は一般的な文言。 */
  changedMessage?: string;
  /** ページを移るとき（結果の見出しへフォーカスを移すなど）。クライアントの部品から渡す。 */
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
  className?: string;
};

/**
 * 一覧のページ送り（docs/DESIGN.md §8.3）。
 * 「全47件中 21〜40件目」と「2 / 3」で今の位置を示し、左右に「前へ」「次へ」を置く。
 * - 端のページでは、その側のボタンを出さずに場所だけ空ける（位置の表示が左右に動かないように）。
 * - 2ページ目以降で前のページのリンク先がない（prevHref が null）ときは、「前へ」の位置に「最初のページへ」を置く。
 * - 結果が1ページに収まるときは何も表示しない。
 * - 結果が変わり、取得した件数・次のページの有無が全体の件数と合わないときは、位置の表示とボタンの代わりに、
 *   案内と「最初のページを表示」だけを出す（§8.3）。一覧の API は行の取得と件数の集計を別々に行うため、
 *   1ページ目でもその間に結果が変わることがある（例：21件あって次のカーソルが返った後、集計までに1件削除され全20件）。
 *   次のどれかに当たるとき：
 *   - 2ページ目以降で、取得した件数が0件（例：2ページ目のカーソルの先が空になった）。1ページ目の0件は結果なしとして何も出さない
 *   - 今のページの終わりが全体の件数を超える（例：先頭側が削除され、全25件で2ページ目に20件が返った）
 *   - 次のページがあるのに、今のページが満杯でない、または今のページで全体の件数に届いている
 *   - 次のページがないのに、今のページで全体の件数に届かない（例：先頭側に追加され、最後のページで全体に届かない）
 * - 今のページの範囲は、実際に取得した件数から示す。
 * - 読み上げでは、ボタンに移る先の範囲（例：「前へ（1〜20件目）」）を、今の位置に「3ページ中2ページ目」を添える。
 * - 何ページ目か分からない（page が null。ページ送りを入れる前の URL から開いた）ときは、件数の範囲と今の位置の代わりに
 *   全体の件数と表示中の件数を示し、「最初のページへ」と「次へ」を置く。取得した件数が0件のときだけ、結果が変わった案内を出す。
 * 一覧の取得はカーソル方式（API-DEC-06）のまま。何ページ目かと前のページのカーソルは画面側で URL に持つ。
 */
export function Pager({
  label, page, pageSize, totalCount, itemCount, prevHref, nextHref, firstHref, changedMessage, onNavigate, className,
}: PagerProps) {
  if (page === null) {
    return <UnknownPositionPager label={label} totalCount={totalCount} itemCount={itemCount} nextHref={nextHref}
      firstHref={firstHref} changedMessage={changedMessage} onNavigate={onNavigate} className={className} />;
  }
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const start = (page - 1) * pageSize + 1;
  const end = start + itemCount - 1;
  const changed = itemCount === 0
    ? page > 1
    : end > totalCount || (nextHref ? itemCount < pageSize || end >= totalCount : end < totalCount);
  if (changed) {
    return (
      <nav className={cx(styles.pager, className)} aria-label={label}>
        <p className={styles.changed}>
          {changedMessage ?? (itemCount === 0
            ? "一覧が変わったため、このページに表示できるものはありません。最初のページから確認してください。"
            : "一覧が変わったため、ページの位置を正しく表示できません。最初のページから確認してください。")}
        </p>
        <Link className={buttonClassName({ variant: "secondary" })} href={firstHref} onClick={onNavigate}>
          最初のページを表示
        </Link>
      </nav>
    );
  }
  if (itemCount === 0 || (totalPages <= 1 && !prevHref && !nextHref)) return null;
  const range = (target: number) => `${(target - 1) * pageSize + 1}〜${Math.min(target * pageSize, totalCount)}件目`;
  const current = `${start}〜${Math.min(end, totalCount)}件目`;

  return (
    <nav className={cx(styles.pager, className)} aria-label={label}>
      <p className={styles.range}>全{totalCount}件中 {current}</p>
      <div className={styles.controls}>
        {prevHref ? (
          <Link className={buttonClassName({ variant: "secondary", className: styles.step })} href={prevHref} rel="prev" onClick={onNavigate}>
            <ChevronLeftIcon size={18} />
            前へ<VisuallyHidden>（{range(page - 1)}）</VisuallyHidden>
          </Link>
        ) : page > 1 ? (
          <Link className={buttonClassName({ variant: "secondary", className: styles.step })} href={firstHref} onClick={onNavigate}>
            <ChevronLeftIcon size={18} />
            最初のページへ<VisuallyHidden>（{range(1)}）</VisuallyHidden>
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

/** 何ページ目か分からない位置のページ送り（`Pager` の page が null）。 */
function UnknownPositionPager({ label, totalCount, itemCount, nextHref, firstHref, changedMessage, onNavigate, className }:
  Pick<PagerProps, "label" | "totalCount" | "itemCount" | "nextHref" | "firstHref" | "changedMessage" | "onNavigate" | "className">) {
  if (itemCount === 0) {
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
  return (
    <nav className={cx(styles.pager, className)} aria-label={label}>
      <p className={styles.range}>全{totalCount}件のうち、続きの{itemCount}件</p>
      <div className={styles.controls}>
        <Link className={buttonClassName({ variant: "secondary", className: styles.step })} href={firstHref} onClick={onNavigate}>
          <ChevronLeftIcon size={18} />
          最初のページへ
        </Link>
        <span />
        {nextHref ? (
          <Link
            className={buttonClassName({ variant: "secondary", className: cx(styles.step, styles.next) })}
            href={nextHref}
            rel="next"
            onClick={onNavigate}
          >
            次へ
            <ChevronRightIcon size={18} />
          </Link>
        ) : (
          <span />
        )}
      </div>
    </nav>
  );
}
