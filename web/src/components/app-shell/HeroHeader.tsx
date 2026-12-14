"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./AppShell.module.css";

/**
 * ヘッダーとヒーローの位置関係。
 * - `top`：ページの先頭。ヘッダーの背面は、ヒーローの上端のスクリムで暗くなっている。
 * - `scrolled`：ヒーローの途中。スクリムが上へ動き、ヘッダーの背面に写真の明るい部分や見出しが来る。
 * - `off`：ヒーローを過ぎた。
 */
export type HeroHeaderPosition = "top" | "scrolled" | "off";

/** ヒーローとヘッダーの今の位置関係を、ヒーローからヘッダーへ伝える。 */
const HeroHeaderContext = createContext<((position: HeroHeaderPosition) => void) | null>(null);

/**
 * 全面のヒーローがある画面（ホーム）のヘッダーと本文（docs/DESIGN.md §7.1・§9.2）。
 * ヘッダーを画面の上に固定してヒーローに重ね、ヒーローの上にある間は白い文字にする。背景はページの先頭では透明にし、
 * スクロールしてヒーローの途中にある間は、写真や見出しの上でも比を保てるよう半透明の紺にする（§3.4）。
 * 最初の表示はページの先頭として描き、スクロールの位置はヒーロー（`useHeroHeaderPosition`）が伝える。
 */
export function HeroHeaderLayout({ header, children }: { header: ReactNode; children: ReactNode }) {
  const [position, setPosition] = useState<HeroHeaderPosition>("top");
  return (
    <HeroHeaderContext.Provider value={setPosition}>
      <header
        className={cx(
          styles.header,
          styles.headerFloating,
          position !== "off" && styles.headerOnHero,
          position === "scrolled" && styles.headerOnHeroScrolled,
        )}
      >
        {header}
      </header>
      {children}
    </HeroHeaderContext.Provider>
  );
}

/** ヒーローとヘッダーの位置関係をヘッダーへ伝える関数。`HeroHeaderLayout` の外では何もしない。 */
export function useHeroHeaderPosition(): (position: HeroHeaderPosition) => void {
  return useContext(HeroHeaderContext) ?? ignorePosition;
}

function ignorePosition() {}
