import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";
import styles from "./VisuallyHidden.module.css";

/** 画面には表示せず、支援技術にだけ伝える文字。 */
export function VisuallyHidden({ className, ...props }: ComponentPropsWithRef<"span">) {
  return <span {...props} className={cx(styles.visuallyHidden, className)} />;
}
