import type { Metadata } from "next";
import { resolveReturnTo } from "@/auth/return-to";
import { SkipLink } from "@/components/app-shell/AppShell";
import { SchoolLogo } from "@/components/app-shell/SchoolLogo";
import LoginForm from "./login-form";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "ログイン | After School Project",
};

type LoginPageProps = {
  searchParams: Promise<{ returnTo?: string | string[] }>;
};

/** ヒーローの画像（docs/DESIGN.md §4.3）。昼の画像だけを使う。 */
const HERO_DIR = "/images/hero/";

function heroSrcSet(name: "landscape" | "portrait", format: "webp" | "jpg", widths: number[]) {
  return widths.map((width) => `${HERO_DIR}${name}-${width}.${format} ${width}w`).join(", ");
}

/**
 * ログイン画面（AU-01。docs/DESIGN.md §9.1）。
 * 広い画面（幅960px以上）は左半分に縦長の写真・右半分にフォーム、狭い画面は上に横長の写真の帯・下にフォームを置く。
 */
export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const returnTo = Array.isArray(params.returnTo) ? "/" : resolveReturnTo(params.returnTo);

  return (
    <div className={styles.page}>
      <SkipLink href="#login-main" />

      {/* 校舎の写真とロゴ。ホームのヒーローと同じ画像で、ログイン前後の印象をつなげる。 */}
      <div className={styles.visual}>
        {/* 向きと幅で画像を選ぶため、next/image ではなく <picture> を使う。読み込むまでは背景のグラデーションを表示する。 */}
        <picture>
          <source
            media="(min-width: 960px)"
            type="image/webp"
            srcSet={heroSrcSet("portrait", "webp", [720, 1080])}
            sizes="50vw"
          />
          <source media="(min-width: 960px)" srcSet={heroSrcSet("portrait", "jpg", [720, 1080])} sizes="50vw" />
          <source type="image/webp" srcSet={heroSrcSet("landscape", "webp", [1280, 1920])} sizes="100vw" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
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

      <main id="login-main" className={styles.main} tabIndex={-1}>
        <div className={styles.panel}>
          <header className={styles.header}>
            <p className={styles.eyebrow} aria-hidden="true">
              SIGN IN
            </p>
            <h1 id="login-title" className={styles.title}>
              ログイン
            </h1>
            <p className={styles.lead}>学校から配布されたログインIDでログインします。</p>
          </header>

          <LoginForm returnTo={returnTo} />

          {/* 再発行の連絡先案内（AU-01）。具体的な連絡先は実演準備（#21）で差し替える。 */}
          <p className={styles.contact}>
            パスワードを忘れた場合やログインできない場合は、開発担当へ連絡してください。
          </p>
        </div>
      </main>
    </div>
  );
}
