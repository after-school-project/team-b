import Link from "next/link";
import type { ReactNode } from "react";
import type { PageInfo } from "@/api/response";
import myStyles from "@/app/me/notices/my-notices.module.css";
import listStyles from "@/app/notices/notices.module.css";
import { ResultsFocus, ResultsPager } from "@/app/results-focus";
import { ArrowLeftIcon, ChevronRightIcon } from "@/components/icons/Icons";
import { PageHeader } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import type { AdminListUrl } from "./admin-list";
import styles from "./review.module.css";
import { TitleFocus } from "./title-focus";

/*
 * 管理エリアの一覧と詳細に共通の部品（docs/DESIGN.md §8.6・§9.13〜§9.14）。見た目は自分のお知らせ（§9.11）にそろえ、
 * ページの見出しの帯だけをネイビー（`tone="admin"`）にする。
 */

const titleId = "admin-title";

/** ネイビーの帯。`badges` は状態のラベル（広い画面では見出しの右、狭い画面では下に並ぶ）、`actions` は帯の右の操作。 */
export function AdminHeader({ label, title, badges, actions, backHref, backLabel, focusTitle = false }: {
  label: string;
  title: string;
  badges?: ReactNode;
  actions?: ReactNode;
  backHref: string;
  backLabel: string;
  /** 開いたときに見出しへフォーカスを移す（一覧と同じパスのまま開く詳細）。 */
  focusTitle?: boolean;
}) {
  return (
    <>
      <PageHeader label={label} title={title} actions={actions} tone="admin" titleId={focusTitle ? titleId : undefined}
        description={badges ? <span className={myStyles.headerBadges}>{badges}</span> : undefined}
        back={<Link className={styles.back} href={backHref}><ArrowLeftIcon size={18} />{backLabel}</Link>} />
      {focusTitle ? <TitleFocus targetId={titleId} /> : null}
    </>
  );
}

/** 一覧の上の下線のタブ（§8.3）。 */
export function AdminTabs({ label, tabs, className }: {
  label: string;
  /** タブの間隔など、画面ごとの指定。 */
  className?: string;
  tabs: readonly { href: string; label: string; current: boolean }[];
}) {
  return (
    <div className={listStyles.toolbar}>
      <nav className={cx(listStyles.sectionNav, className)} aria-label={label}>
        {tabs.map((tab) => (
          <Link key={tab.href} href={tab.href} aria-current={tab.current ? "page" : undefined}>{tab.label}</Link>
        ))}
      </nav>
    </div>
  );
}

/** 結果の見出しと、結果を出せないときの案内の ID。絞り込み・ページ送りの後のフォーカス先。 */
export const resultsId = "admin-results";
const resultsErrorId = "admin-results-error";

/** 一覧の行。リンクは題名に付け、行全体を押せるように広げる（§8.3）。 */
export function AdminRow({ href, title, linkLabel, badges, children }: {
  href: string;
  title: string;
  /** 表示上の題名だけではリンク先を区別できない場合の名前。 */
  linkLabel?: string;
  badges: ReactNode;
  /** 申請者・日時などの補足。 */
  children: ReactNode;
}) {
  return (
    <li className={listStyles.row}>
      <p className={listStyles.rowBadges}>{badges}</p>
      <h3 className={listStyles.rowTitle}><Link className={listStyles.rowLink} href={href} aria-label={linkLabel}>{title}</Link></h3>
      <p className={listStyles.rowMeta}>{children}</p>
      <ChevronRightIcon className={listStyles.rowChevron} size={20} />
    </li>
  );
}

/** 一覧の結果：件数の見出し・注記・行・ページ送り。2ページ目以降が空になったときは、ページ送りの案内だけを出す。 */
export function AdminResults({ heading, unit = "件", note, emptyTitle, pagerLabel, url, page, children }: {
  heading: string;
  /** 件数の単位。 */
  unit?: string;
  /** 並び順などの注記。行があるときだけ出す。 */
  note?: string;
  emptyTitle: string;
  pagerLabel: string;
  url: AdminListUrl;
  page: PageInfo;
  /** `AdminRow` の並び。 */
  children: ReactNode[];
}) {
  const { firstHref, prevHref, nextHref } = url.hrefs(page.nextCursor);
  const count = children.length;
  return (
    <>
      <section className={listStyles.results} aria-labelledby={resultsId}>
        <h2 id={resultsId} className={listStyles.resultsTitle} tabIndex={-1}>
          {heading} <span className={listStyles.count}>{page.totalCount}</span>{unit}
        </h2>
        {note && count > 0 ? <p className={styles.listNote}>{note}</p> : null}
        {count > 0 ? <ul className={listStyles.list}>{children}</ul> : url.page === 1 ? (
          <div className={listStyles.empty}><h3 className={listStyles.emptyTitle}>{emptyTitle}</h3></div>
        ) : null}
        <ResultsPager label={pagerLabel} page={url.page} pageSize={page.limit} totalCount={page.totalCount} itemCount={count}
          prevHref={prevHref} nextHref={nextHref} firstHref={firstHref}
          changedMessage={count === 0 ? "一覧が更新されました。最初のページから確認してください。" : undefined} />
      </section>
      {/* サーバーで描画するたびに作り直し、絞り込み・ページ送りの後なら結果の見出しへフォーカスを移す。 */}
      <ResultsFocus key={crypto.randomUUID()} targetId={resultsId} />
    </>
  );
}

/** 一覧を出せないとき（条件の誤り・続きを表示できない・権限がない）の案内。 */
export function AdminListError({ message, firstHref, linkLabel = "最初のページを表示する" }: {
  message: string;
  firstHref: string;
  linkLabel?: string;
}) {
  return (
    <>
      <div id={resultsErrorId} className={listStyles.error} role="alert" tabIndex={-1}>
        <p>{message}</p>
        <Link href={firstHref}>{linkLabel}</Link>
      </div>
      <ResultsFocus key={crypto.randomUUID()} targetId={resultsErrorId} />
    </>
  );
}

/** 詳細の左右の並び：左に案内と内容、幅960px以上では右（300px）に審査・公開管理の面。狭い画面では下に置く。 */
export function AdminDetail({ children, side, sideTitle, sideHeadingId = "admin-side" }: {
  children: ReactNode;
  side: ReactNode;
  sideTitle: string;
  sideHeadingId?: string;
}) {
  return (
    <div className={myStyles.page}>
      <div className={myStyles.detailGrid}>
        <div className={`${myStyles.detailMain} ${styles.main}`}>{children}</div>
        <section className={`${myStyles.summary} ${styles.side}`} aria-labelledby={sideHeadingId}>
          <h2 id={sideHeadingId} className={myStyles.panelTitle}>{sideTitle}</h2>
          {side}
        </section>
      </div>
    </div>
  );
}
