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
 * - emphasis：強調（通知の未読など）。濃い背景に白い文字で示す。
 */
export type StatusTone = "info" | "success" | "warning" | "danger" | "neutral" | "emphasis";

export type StatusBadgeOptions = {
  /** 背景を塗らず、白い背景にする。通知の種別に使う（2026-12-13 決定。docs/DESIGN.md §8.9）。 */
  plain?: boolean;
};

/** 状態ラベルのクラス名を返す。 */
export function statusBadgeClassName(tone: StatusTone, className?: string, { plain = false }: StatusBadgeOptions = {}) {
  return cx(styles.badge, styles[tone], plain && styles.plain, className);
}

export type StatusBadgeProps = ComponentPropsWithRef<"span"> & StatusBadgeOptions & {
  tone: StatusTone;
};

/** 状態ラベル。状態は必ず文字で示し、色は補助として使う。 */
export function StatusBadge({ tone, plain, className, ...props }: StatusBadgeProps) {
  return <span {...props} className={statusBadgeClassName(tone, className, { plain })} />;
}
