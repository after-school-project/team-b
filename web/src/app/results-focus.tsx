"use client";

import { usePathname } from "next/navigation";
import { useEffect, type MouseEvent } from "react";
import { Pager, type PagerProps } from "@/components/ui";

/*
 * 一覧（Q&A一覧・卒業生検索・自分のQ&A）の検索・「条件をクリア」・ページ送りの後に、結果の見出しへフォーカスを移す（docs/DESIGN.md §8.3）。
 * 操作したときに移動先の URL を印として残し、画面を作り直した後（サーバーの描画ごとに `ResultsFocus` を作り直す）、
 * 今の URL がその移動先と同じときだけ移す。印は一度確かめたら捨てる。
 * 応答を待つ間にほかの画面へ移ったとき（主要メニューから別の一覧やホームを開くなど）は、移った先の URL が印と違うため移さず、
 * その場で印を捨てる（`ResultsFocusReset` をルートのレイアウトに置き、結果の見出しのない画面でも捨てる）。
 * 最初に開いたときや、ほかの画面から来たときは移さない。JavaScript がないときは通常の GET の遷移になり、フォーカスは移さない。
 */

/** 移動先の URL（パスと、名前で並べた検索条件）。印がないときは null。 */
let focusAfterNavigation: string | null = null;

/** 印の移動先のパス。 */
function requestedPath(requested: string) {
  return requested.slice(0, requested.indexOf("?"));
}

/** URL を比べられる形にする。検索条件は名前で並べる（同じ名前の値の順は保つ）。 */
function urlKey(href: string) {
  const url = new URL(href, window.location.href);
  const params = [...url.searchParams].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${url.pathname}?${new URLSearchParams(params)}`;
}

/** `href` へ移って画面を作り直した後、結果の見出し（またはキーワードの欄・エラーの案内）へフォーカスを移す。 */
export function requestResultsFocus(href: string) {
  focusAfterNavigation = urlKey(href);
}

/** 同じタブで開くクリックか。修飾キー付き（別のタブ・ウィンドウ）では元の画面に残るため、フォーカスを移さない。 */
function opensInPlace(event: MouseEvent<HTMLAnchorElement>) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * 印があれば、`targetId` の要素へフォーカスを移す。サーバーの描画ごとに `key` を変えて置き、作り直すたびに確かめる。
 * キーワードが長すぎるときはキーワードの欄、結果を出せないときはエラーの案内を `targetId` にする。
 */
export function ResultsFocus({ targetId }: { targetId: string }) {
  useEffect(() => {
    const requested = focusAfterNavigation;
    if (!requested) return;
    focusAfterNavigation = null;
    // 移動先と違う画面（操作の後にほかの画面へ移った）では移さない。
    if (requested !== urlKey(window.location.href)) return;
    document.getElementById(targetId)?.focus();
  }, [targetId]);
  return null;
}

/**
 * 画面のパスが印の移動先と違うパスに変わったら、印を捨てる。ルートのレイアウトに1つ置く。
 * 一覧の `ResultsFocus` は結果の見出しのある画面にしかないため、ホームなどへ移ったときの中断した印をここで捨てる。
 * 移動先の画面では、子の `ResultsFocus` が先に印を確かめて捨てる（同じパスで検索条件だけが変わる移動もそこで確かめる）。
 */
export function ResultsFocusReset() {
  const pathname = usePathname();
  useEffect(() => {
    if (focusAfterNavigation && requestedPath(focusAfterNavigation) !== pathname) focusAfterNavigation = null;
  }, [pathname]);
  return null;
}

/** ページ送り。移った先で結果の見出しへフォーカスを移す。 */
export function ResultsPager(props: Omit<PagerProps, "onNavigate">) {
  return <Pager {...props} onNavigate={(event) => { if (opensInPlace(event)) requestResultsFocus(event.currentTarget.href); }} />;
}
