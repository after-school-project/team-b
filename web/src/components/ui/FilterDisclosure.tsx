"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "./cx";
import styles from "./FilterDisclosure.module.css";

export type FilterDisclosureProps = {
  /** 見出し「絞り込み」の右に出す、現在の条件（例：「すべての状態・新しい順」）。 */
  summary: ReactNode;
  /** 条件を指定しているか。指定しているときは開き、指定していないときは閉じる（値が変わるたびに合わせる）。 */
  applied: boolean;
  /** 見出しの文言。既定は「絞り込み」。 */
  label?: string;
  /** 外側の枠・区切り線など、置く場所ごとの指定。 */
  className?: string;
  children: ReactNode;
};

/**
 * 絞り込みの折りたたみ（docs/DESIGN.md §8.2）。見出し「絞り込み」と現在の条件を出し、どの画面幅でも開閉できる。
 * サーバーでは開いた状態で描画し、JavaScript がなくても使えるようにする。表示した後と applied が変わったときに、
 * 条件を指定していれば開き、指定していなければ閉じて結果を上に寄せる（利用者が開閉した後も、条件が変われば合わせる）。
 */
export function FilterDisclosure({ summary, applied, label = "絞り込み", className, children }: FilterDisclosureProps) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.open = applied;
  }, [applied]);
  return (
    <details ref={ref} className={cx(styles.filters, className)} open>
      <summary className={styles.summary}>
        <span className={styles.label}>{label}</span>
        <span className={styles.current}>{summary}</span>
      </summary>
      <div className={styles.body}>{children}</div>
    </details>
  );
}
