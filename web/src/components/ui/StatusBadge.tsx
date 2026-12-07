import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";
import styles from "./StatusBadge.module.css";

/**
 * 状態ラベルの種類。
 * - info：案内（カテゴリー、区分など）
 * - success：成功（解決済み、公開中など）
 * - warning：注意（未解決、審査中など）
 * - danger：エラー（停止中、却下など）
 * - neutral：終了（非表示、削除済みなど）
 */
export type StatusTone = "info" | "success" | "warning" | "danger" | "neutral";

/** 状態ラベルのクラス名を返す。 */
export function statusBadgeClassName(tone: StatusTone, className?: string) {
  return cx(styles.badge, styles[tone], className);
}

export type StatusBadgeProps = ComponentPropsWithRef<"span"> & {
  tone: StatusTone;
};

/** 状態ラベル。状態は必ず文字で示し、色は補助として使う。 */
export function StatusBadge({ tone, className, ...props }: StatusBadgeProps) {
  return <span {...props} className={statusBadgeClassName(tone, className)} />;
}
