"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useHeroHeaderPosition } from "@/components/app-shell/HeroHeader";
import { VisuallyHidden } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { HERO_LIGHTING_RECHECK_MS, heroLightingAt, type HeroLighting } from "./home-hero-lighting";
import styles from "./home-hero.module.css";

/*
 * 背景は、校舎の3Dモデルを Blender の Cycles で描画した静止画（docs/DESIGN.md §4.3・§4.4）。
 * 横長の画面は建物を右に置いた構図、縦長の画面は建物を上に置いた構図を使い分ける。
 * 描画し直す手順は tools/blender/render-hero.py の冒頭を参照する。幅の一覧は export-hero-images.py の WIDTHS と同じにする。
 */
const HERO_IMAGE_DIR = { day: "/images/hero/", night: "/images/hero/night/" } as const satisfies Record<HeroLighting, string>;
const LANDSCAPE_WIDTHS = [1280, 1920, 2560];
const PORTRAIT_WIDTHS = [720, 1080];
/** home-hero.module.css の横長の構図に切り替える条件と同じ。 */
const LANDSCAPE_MEDIA = "(min-aspect-ratio: 11/10) and (min-width: 640px)";

function heroSrcSet(directory: string, name: "landscape" | "portrait", format: "webp" | "jpg", widths: number[]) {
  return widths.map((width) => `${directory}${name}-${width}.${format} ${width}w`).join(", ");
}

type HomeHeroProps = {
  /** サーバーで描いたときの昼・夜。ブラウザーでは表示の直後に時刻を確かめ直す。 */
  initialLighting: HeroLighting;
  /** 「コミュニティを見る」の移動先（最初の領域の ID）。 */
  contentId: string;
  /** 移動した後にフォーカスを移す、最初の領域の見出しの ID。 */
  contentHeadingId: string;
};

/**
 * ホーム（GE-01）のファーストビュー（docs/DESIGN.md §4.3・§9.2）。
 * 東京時間の18:00〜翌5:00は夜、それ以外は昼の画像とスクリムにする。開いたままでも30秒ごとと、
 * ウィンドウにフォーカスが戻ったときに確かめ直し、再読み込みせずに切り替える。切り替えても文字の位置は変えない。
 */
export function HomeHero({ initialLighting, contentId, contentHeadingId }: HomeHeroProps) {
  const heroRef = useRef<HTMLElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [lighting, setLighting] = useState<HeroLighting>(initialLighting);
  const [loadedLighting, setLoadedLighting] = useState<HeroLighting | null>(null);
  const setHeaderPosition = useHeroHeaderPosition();
  const imageDir = HERO_IMAGE_DIR[lighting];

  useEffect(() => {
    const update = () => setLighting(heroLightingAt(new Date()));
    // サーバーで描いた時刻からの経過と、ブラウザーの時計との差を、表示の直後に反映する。
    update();
    const timer = window.setInterval(update, HERO_LIGHTING_RECHECK_MS);
    window.addEventListener("focus", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, []);

  // キャッシュから読み込んだ画像は、描画の前に load が終わっていることがあるため、読み込み済みかも確かめる。
  useEffect(() => {
    const image = imageRef.current;
    if (image?.complete && image.naturalWidth > 0) setLoadedLighting(lighting);
  }, [lighting]);

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = hero.getBoundingClientRect();
      // ヒーローの下端がヘッダーより下にある間は、ヘッダーを白い文字にする。背景は、ページの先頭では透明にし、
      // スクロールした後はヒーローの上端のスクリムが上へ動いてヘッダーの背面が明るくなるため、半透明の紺にする。
      const headerHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height")) || 64;
      setHeaderPosition(rect.bottom <= headerHeight ? "off" : rect.top < -0.5 ? "scrolled" : "top");
      // 背景をスクロールより遅く動かして奥行きを出す。動きを減らす設定では動かさない（§11）。
      const progress = reducedMotion.matches ? 0 : Math.min(Math.max(-rect.top / rect.height, 0), 1);
      hero.style.setProperty("--hero-parallax", progress.toFixed(4));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    reducedMotion.addEventListener("change", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      reducedMotion.removeEventListener("change", schedule);
      setHeaderPosition("off");
    };
  }, [setHeaderPosition]);

  // ページ内の移動（スクロール）はリンクのまま行い、移動先の見出しへフォーカスも移して、続けて Tab で一覧へ進めるようにする。
  const moveFocusToContent = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    requestAnimationFrame(() => document.getElementById(contentHeadingId)?.focus({ preventScroll: true }));
  };

  return (
    <section ref={heroRef} className={styles.hero} data-lighting={lighting} aria-labelledby="home-title">
      <div className={cx(styles.backdrop, loadedLighting === lighting && styles.backdropLoaded)}>
        {/* 校舎は見出しの背景の装飾として扱い、代替テキストは空にする。向きと幅で選ぶため next/image ではなく <picture> を使う。 */}
        <picture key={lighting}>
          <source media={LANDSCAPE_MEDIA} type="image/webp" sizes="100vw"
            srcSet={heroSrcSet(imageDir, "landscape", "webp", LANDSCAPE_WIDTHS)} />
          <source media={LANDSCAPE_MEDIA} sizes="100vw" srcSet={heroSrcSet(imageDir, "landscape", "jpg", LANDSCAPE_WIDTHS)} />
          <source type="image/webp" sizes="100vw" srcSet={heroSrcSet(imageDir, "portrait", "webp", PORTRAIT_WIDTHS)} />
          <img
            ref={imageRef}
            className={styles.backdropImage}
            src={`${imageDir}portrait-1080.jpg`}
            srcSet={heroSrcSet(imageDir, "portrait", "jpg", PORTRAIT_WIDTHS)}
            sizes="100vw"
            alt=""
            fetchPriority="high"
            onLoad={() => setLoadedLighting(lighting)}
          />
        </picture>
      </div>
      <div className={styles.scrim} aria-hidden="true" />

      <div className={styles.inner}>
        <h1 id="home-title" className={styles.title}>
          <VisuallyHidden>ホーム：</VisuallyHidden>
          <span className={styles.titleLine}>AFTER SCHOOL</span>
          <span className={styles.titleLine}>PROJECT</span>
        </h1>
        <p className={styles.lead}>学校・在校生・卒業生をつなぐコミュニティ</p>
      </div>

      {/* 最初の領域（最新のQ&A）へ移動する。写真を主役にするため大きなボタンは置かず、右下の小さなリンクにする（§9.2）。 */}
      <a className={styles.scroll} href={`#${contentId}`} onClick={moveFocusToContent}>
        コミュニティを見る
        <span className={styles.scrollLine} aria-hidden="true" />
      </a>
    </section>
  );
}
