import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import styles from "./Heading.module.css";

export type PageHeaderProps = {
  /** ページの `<h1>`。 */
  title: ReactNode;
  /** タイトルの下に表示する説明。 */
  description?: ReactNode;
  /** 状態ラベルなど、タイトルと説明の後に置く内容。 */
  children?: ReactNode;
  /** 主要操作（「質問を投稿」など）。帯ではピル型のボタンを置く。 */
  actions?: ReactNode;
  /**
   * 英字の見出し（例：QUESTIONS、ADMIN）。装飾として読み上げない。
   * 指定すると、ページの見出しの帯（docs/DESIGN.md §8.6）で表示する。指定しない画面は、フェーズ3で作り直すまで
   * 置き換え前の見出し（タイトル・説明・主要操作を縦に並べる）のまま表示する。
   */
  label?: string;
  /** 見出しの上に置く「一覧へ戻る」などのリンク（帯のときだけ）。 */
  back?: ReactNode;
  /** admin：管理エリアの画面。ネイビーの低い帯にする（帯のときだけ）。 */
  tone?: "default" | "admin";
  /** ナビゲーションから開く一覧の画面（Q&A・お知らせ・イベント・卒業生検索）。帯の高さをそろえる（帯のときだけ）。 */
  even?: boolean;
  /** 低い帯。作成・編集のフォームの画面で使う。管理エリアの帯は常に低い帯にする（帯のときだけ）。 */
  compact?: boolean;
  /** 外側の要素。既定は header。 */
  as?: "header" | "div";
  /** 見出しの ID。指定すると、画面を開いたときなどにフォーカスを移せる（帯のときだけ）。 */
  titleId?: string;
  className?: string;
};

/**
 * ページの見出し。`label` を指定するとページの見出しの帯、指定しないと置き換え前の見出しで表示する。
 * どちらもタイトル・説明・状態ラベルなど・主要操作の順に並べる。
 */
export function PageHeader(props: PageHeaderProps) {
  return props.label === undefined ? <LegacyPageHeader {...props} /> : <PageHeaderBand {...props} label={props.label} />;
}

function LegacyPageHeader({ title, description, children, actions, as: Element = "header", titleId, className }: PageHeaderProps) {
  return (
    <Element className={cx(styles.pageHeader, className)}>
      <h1 id={titleId} className={styles.pageTitle}>{title}</h1>
      {description ? <p className={styles.description}>{description}</p> : null}
      {children}
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </Element>
  );
}

function PageHeaderBand({
  label, title, description, children, actions, back, tone = "default", even = false, compact = false,
  as: Element = "header", titleId, className,
}: PageHeaderProps & { label: string }) {
  const admin = tone === "admin";
  return (
    <Element
      className={cx(styles.band, admin && styles.admin, (compact || admin) && styles.compact, even && styles.even, className)}
    >
      <div className={styles.inner}>
        {back ? (
          <div className={styles.back}>{back}</div>
        ) : admin ? (
          // 管理エリアの帯は高さをそろえるため、戻るリンクがない画面（管理ホーム）でも同じ場所を空ける。
          <div className={styles.backSpace} aria-hidden="true" />
        ) : null}
        <div className={styles.row}>
          <div className={styles.text}>
            <p className={styles.display} aria-hidden="true">{label}</p>
            <h1 id={titleId} className={styles.title} tabIndex={titleId ? -1 : undefined}>{title}</h1>
            {description ? <p className={styles.bandDescription}>{description}</p> : null}
            {children}
          </div>
          {actions ? <div className={styles.bandActions}>{actions}</div> : null}
        </div>
      </div>
    </Element>
  );
}

/** ページの `<h1>` を PageHeader の外に置く場合のクラス名を返す。 */
export function pageTitleClassName(className?: string) {
  return cx(styles.pageTitle, className);
}

export type SectionHeadingProps = ComponentPropsWithRef<"h2"> & {
  /** 見出しの階層。既定は h2。 */
  level?: 2 | 3;
};

/** セクションの見出し。 */
export function SectionHeading({ level = 2, className, ...props }: SectionHeadingProps) {
  const Heading = `h${level}` as const;
  return <Heading {...props} className={cx(styles.sectionTitle, className)} />;
}
