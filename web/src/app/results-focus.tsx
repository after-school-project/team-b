"use client";

import { useEffect, type MouseEvent } from "react";
import { Pager, type PagerProps } from "@/components/ui";

/*
 * 一覧（Q&A一覧・卒業生検索・自分のQ&A）の検索・「条件をクリア」・ページ送りの後に、結果の見出しへフォーカスを移す（docs/DESIGN.md §8.3）。
 * 操作したときに印を付け、画面を作り直した後（サーバーの描画ごとに `ResultsFocus` を作り直す）に印があれば移す。
 * 最初に開いたときや、ほかの画面から来たときは移さない。JavaScript がないときは通常の GET の遷移になり、フォーカスは移さない。
 */

let focusAfterNavigation = false;

/** 次に画面を作り直した後、結果の見出し（またはキーワードの欄・エラーの案内）へフォーカスを移す。 */
export function requestResultsFocus() {
  focusAfterNavigation = true;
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
    if (!focusAfterNavigation) return;
    focusAfterNavigation = false;
    document.getElementById(targetId)?.focus();
  }, [targetId]);
  return null;
}

/** ページ送り。移った先で結果の見出しへフォーカスを移す。 */
export function ResultsPager(props: Omit<PagerProps, "onNavigate">) {
  return <Pager {...props} onNavigate={(event) => { if (opensInPlace(event)) requestResultsFocus(); }} />;
}
