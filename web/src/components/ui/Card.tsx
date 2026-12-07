import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";
import styles from "./Card.module.css";

type CardElement = "div" | "section" | "article" | "aside";

export type CardProps<T extends CardElement = "div"> = ComponentPropsWithRef<T> & {
  /** 描画する要素。見出しを持つまとまりは section、投稿などは article にする。既定は div。 */
  as?: T;
  /** 中身を縦に並べ、間隔をそろえる。 */
  stack?: boolean;
};

/** カードのクラス名を返す。 */
export function cardClassName({ stack = false, className }: { stack?: boolean; className?: string } = {}) {
  return cx(styles.card, stack && styles.stack, className);
}

/** 白背景・薄い境界線のカード。 */
export function Card<T extends CardElement = "div">({ as, stack = false, className, ...props }: CardProps<T>) {
  const Element = (as ?? "div") as CardElement;
  return <Element {...(props as ComponentPropsWithRef<"div">)} className={cardClassName({ stack, className })} />;
}
