import { cx } from "./cx";
import styles from "./Avatar.module.css";

const tones = ["blue", "orange", "sky", "sand"] as const;

/** 表示名から色を決める（同じ人は常に同じ色）。 */
export function avatarTone(name: string): (typeof tones)[number] {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return tones[hash % tones.length];
}

export type AvatarProps = {
  /** 表示名。最初の1文字を丸の中に表示する。 */
  name: string;
  /** 大きさ。sm 32px・md 40px（既定）・xl 88px（幅768px以上は120px。プロフィール）。 */
  size?: "sm" | "md" | "xl";
  className?: string;
};

/**
 * 頭文字のアイコン（docs/DESIGN.md §8.8）。表示名の隣に置く装飾で、読み上げない（名前は隣の文字で伝える）。
 * 画像のアップロードは PoC の対象外のため、頭文字だけで示す。文字はネイビーで、4色の背景のどれでも 4.5:1 以上。
 */
export function Avatar({ name, size = "md", className }: AvatarProps) {
  const initial = [...name.trim()][0] ?? "?";
  return (
    <span className={cx(styles.avatar, styles[size], styles[avatarTone(name)], className)} aria-hidden="true">
      {initial}
    </span>
  );
}
