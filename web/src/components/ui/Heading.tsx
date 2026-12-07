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
  /** 主要操作（「質問する」など）。説明の後に並べる。 */
  actions?: ReactNode;
  /** 外側の要素。既定は header。 */
  as?: "header" | "div";
  titleId?: string;
  className?: string;
};

/** ページの見出し。タイトル・説明・主要操作の順に並べる。 */
export function PageHeader({ title, description, children, actions, as: Element = "header", titleId, className }: PageHeaderProps) {
  return (
    <Element className={cx(styles.pageHeader, className)}>
      <h1 id={titleId} className={styles.pageTitle}>{title}</h1>
      {description ? <p className={styles.description}>{description}</p> : null}
      {children}
      {actions ? <div className={styles.actions}>{actions}</div> : null}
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
