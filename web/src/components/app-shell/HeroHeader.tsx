"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./AppShell.module.css";

/** ヒーローが今ヘッダーの裏にあるかを、ヒーローからヘッダーへ伝える。 */
const HeroHeaderContext = createContext<((overlapping: boolean) => void) | null>(null);

/**
 * 全面のヒーローがある画面（ホーム）のヘッダーと本文（docs/DESIGN.md §7.1・§9.2）。
 * ヘッダーを画面の上に固定してヒーローに重ね、ヒーローの上にある間は背景を透明・白い文字にする。
 * 最初の表示はヒーローの上（ページの先頭）として描き、スクロールの位置はヒーロー（`useHeroHeaderOverlap`）が伝える。
 */
export function HeroHeaderLayout({ header, children }: { header: ReactNode; children: ReactNode }) {
  const [onHero, setOnHero] = useState(true);
  return (
    <HeroHeaderContext.Provider value={setOnHero}>
      <header className={cx(styles.header, styles.headerFloating, onHero && styles.headerOnHero)}>
        {header}
      </header>
      {children}
    </HeroHeaderContext.Provider>
  );
}

/** ヒーローがヘッダーの裏にあるかをヘッダーへ伝える関数。`HeroHeaderLayout` の外では何もしない。 */
export function useHeroHeaderOverlap(): (overlapping: boolean) => void {
  return useContext(HeroHeaderContext) ?? ignoreOverlap;
}

function ignoreOverlap() {}
