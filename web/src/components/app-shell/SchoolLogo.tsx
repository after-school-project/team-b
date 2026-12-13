import { cx } from "@/components/ui/cx";
import styles from "./SchoolLogo.module.css";

/** 学校の正式なロゴ画像の白い背景を透過させ、ロゴの範囲で余白を詰めたもの（396×480。docs/DESIGN.md §4.2）。 */
const LOGO_SRC = "/images/logo/school-logo.webp";

export type SchoolLogoProps = {
  /**
   * ロゴ単独で意味を伝える場所（ログイン画面の写真の上など）だけに指定する（例：「さいたまIT・WEB専門学校」）。
   * リンクの中など、名前が別にある場所では省略して読み上げない。
   */
  label?: string;
  /** 大きさは --school-logo-height（ロゴの高さ）で指定する。既定は 40px（幅1024px以上は48px）。 */
  className?: string;
};

/**
 * 学校のロゴマーク（さいたまIT・WEB専門学校）。図形と色をそのまま使い、背景は透過のまま置く。
 * 色の変更・変形・一部の切り取り・影の追加・白い台紙は行わない（§4.2）。
 */
export function SchoolLogo({ label, className }: SchoolLogoProps) {
  return (
    <span className={cx(styles.logo, className)}>
      {/* 小さな固定の画像のため、next/image の最適化は使わない。 */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className={styles.mark}
        src={LOGO_SRC}
        // 属性は既定の表示の大きさ（高さ40px、比率 396:480）にする。画面の移動中に CSS が一時的に
        // 当たらない間も、画像の本来の大きさ（396px）で広がって横スクロールを生まないようにするため。
        width={33}
        height={40}
        alt={label ?? ""}
        decoding="async"
      />
    </span>
  );
}
