"use client";

import { useEffect, useEffectEvent, useRef } from "react";

/** 画面を離れる操作。確認で「離れる」を選んだときに続ける移動先。 */
export type LeaveTarget = { href: string };

/**
 * 二度と表示できない内容（設定用リンク）を残したまま画面を離れる操作を止め、`onAttempt` で確認を出す。
 * - 画面内のリンク：移動を止める。
 * - ブラウザーの「戻る」：止められないため、同じURLの履歴を1つ重ねておき、そこから戻った時点で確認を出す。
 * - 再読み込み・タブを閉じる：ブラウザーの確認に任せる（`unloadOnly` の間はこれだけを使う）。
 */
export function useLeaveGuard(
  { active, unloadOnly = false, backHref }: { active: boolean; unloadOnly?: boolean; backHref: string },
  onAttempt: (target: LeaveTarget) => void,
) {
  /** 重ねた履歴の上にいるか。 */
  const held = useRef(false);
  const attempt = useEffectEvent(onAttempt);

  useEffect(() => {
    if (!active && !unloadOnly) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [active, unloadOnly]);

  useEffect(() => {
    if (!active) return;
    if (!held.current) {
      window.history.pushState(null, "", window.location.href);
      held.current = true;
    }
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // 「本文へ移動」など、同じ画面の中の移動は止めない。
      if (url.hash && url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      attempt({ href: url.pathname + url.search + url.hash });
    }
    // リンクの部品（next/link）の処理より先に止める。
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [active]);

  useEffect(() => {
    function onPopState(event: PopStateEvent) {
      // 画面内の移動（`#`）でも届く。履歴の状態がないため区別できる。
      if (!held.current || event.state === null) return;
      held.current = false;
      if (active) {
        window.history.pushState(null, "", window.location.href);
        held.current = true;
        attempt({ href: backHref });
      } else {
        // 確認が要らなくなった後は、重ねた分も含めて1回で戻す。
        window.history.back();
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [active, backHref]);
}
