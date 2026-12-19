"use client";

import { useEffect, useState } from "react";

/**
 * 画面をまたぐ成功の案内（チャンネルの作成・削除の後に、移った先で出す）。ブラウザーの中だけで持つ。
 * 移った先では、見出しへフォーカスを移して案内を読み上げる（docs/DESIGN.md §9.22）。
 */
type Flash = { text: string; /** 画面には出さず、読み上げだけで伝える。 */ spokenOnly: boolean };

const none: Flash = { text: "", spokenOnly: false };
let pending = none;

export function setFlash(text: string, { spokenOnly = false } = {}) {
  pending = { text, spokenOnly };
}

/** 移る前に残された案内を1度だけ受け取り、`headingId` の見出しへフォーカスを移す。null なら受け取らない。 */
export function useFlash(headingId: string | null): Flash {
  const [flash] = useState(() => headingId === null ? none : pending);
  useEffect(() => {
    if (headingId === null) return;
    // 開発時の StrictMode は初期化を2回呼ぶため、描画の後に消す。
    pending = none;
    if (flash.text) document.getElementById(headingId)?.focus({ preventScroll: true });
  }, [headingId, flash]);
  return flash;
}
