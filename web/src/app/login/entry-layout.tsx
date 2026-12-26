import type { ReactNode } from "react";
import { SkipLink } from "@/components/app-shell/AppShell";
import { SchoolLogo } from "@/components/app-shell/SchoolLogo";
import styles from "./page.module.css";

/** 「本文へ移動」の移動先。 */
export const entryMainId = "entry-main";

/** ヒーローの画像（docs/DESIGN.md §4.3）。昼の画像だけを使う。 */
const HERO_DIR = "/images/hero/";

/**
 * 左半分の写真の枠が横長になる画面。縦長の画像では校舎の屋根から足元までが入りきらないため、横長の画像を使う。
 * page.module.css の同じ条件（画像の位置）とそろえる。
 */
const WIDE_PANEL = "(min-width: 960px) and (min-aspect-ratio: 43/20)";

/**
 * 横長の画像（16:10）は、枠の高さ（600px以上）に合わせて拡大される。
 * 上限は、page.module.css の写真の幅の上限（.visual の flex）とそろえる。
 */
const WIDE_PANEL_SIZES = "min(max(50vw, 160vh, 960px), max(178vh, 1068px))";

function heroSrcSet(name: "landscape" | "portrait", format: "webp" | "jpg", widths: number[]) {
  return widths.map((width) => `${HERO_DIR}${name}-${width}.${format} ${width}w`).join(", ");
}

/**
 * ログイン前の画面の配置（AU-01・AU-06。docs/DESIGN.md §9.1・§9.25）。
 * 広い画面（幅960px以上）は左半分に縦長の写真（とても横長の画面では横長の写真）・右半分にフォーム、狭い画面は上に横長の写真の帯・下にフォームを置く。
 */
export function EntryLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.page}>
      <SkipLink href={`#${entryMainId}`} />

      {/* 校舎の写真とロゴ。ホームのヒーローと同じ画像で、ログイン前後の印象をつなげる。 */}
      <div className={styles.visual}>
        {/* 向きと幅で画像を選ぶため、next/image ではなく <picture> を使う。読み込むまでは背景のグラデーションを表示する。 */}
        <picture>
          <source
            media={WIDE_PANEL}
            type="image/webp"
            srcSet={heroSrcSet("landscape", "webp", [1280, 1920, 2560])}
            sizes={WIDE_PANEL_SIZES}
          />
          <source
            media={WIDE_PANEL}
            srcSet={heroSrcSet("landscape", "jpg", [1280, 1920, 2560])}
            sizes={WIDE_PANEL_SIZES}
          />
          <source
            media="(min-width: 960px)"
            type="image/webp"
            srcSet={heroSrcSet("portrait", "webp", [720, 1080])}
            sizes="50vw"
          />
          <source media="(min-width: 960px)" srcSet={heroSrcSet("portrait", "jpg", [720, 1080])} sizes="50vw" />
          <source type="image/webp" srcSet={heroSrcSet("landscape", "webp", [1280, 1920])} sizes="100vw" />
          <img
            className={styles.visualImage}
            src={`${HERO_DIR}landscape-1280.jpg`}
            srcSet={heroSrcSet("landscape", "jpg", [1280, 1920])}
            sizes="100vw"
            alt=""
            decoding="async"
          />
        </picture>
        <div className={styles.scrim} aria-hidden="true" />
        <div className={styles.visualInner}>
          <p className={styles.visualBrand}>
            <SchoolLogo className={styles.visualLogo} label="さいたまIT・WEB専門学校" />
          </p>
          <p className={styles.visualTitle} aria-hidden="true">
            <span>AFTER SCHOOL</span>
            <span>PROJECT</span>
          </p>
          <p className={styles.caption} aria-hidden="true">
            SAITAMA IT &amp; WEB COLLEGE
          </p>
        </div>
      </div>

      <main id={entryMainId} className={styles.main} tabIndex={-1}>
        <div className={styles.panel}>{children}</div>
      </main>
    </div>
  );
}
