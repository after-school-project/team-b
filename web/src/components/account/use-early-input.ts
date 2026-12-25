import { useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

/*
 * 欄に入っている値が、利用者の入力か、ブラウザーが復元した値かは区別できない。「戻る」で開いた画面では、離れる前の値が復元される。
 * 保存済みの内容を編集する form には `autoComplete="off"` を付けて復元を止める。付けないと、離れている間に更新された内容を、
 * 最新の版番号のまま古い値で上書きし、競合として検出できない。
 */

const subscribe = () => () => {};

/** 画面が動き始めたか。サーバーの描画と、それを引き継ぐ最初の描画だけ false になり、画面の中の移動で開いたときは最初から true。 */
export function useStarted() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}

/** 初期値から変わっている欄の値。変わっていなければ undefined。ラジオボタンと選択欄は、選ばれている選択肢の値を返す。 */
function changedValue(field: Element | RadioNodeList | null | undefined) {
  if (field instanceof RadioNodeList) {
    for (const option of field) {
      if (option instanceof HTMLInputElement && option.checked && !option.defaultChecked) return option.value;
    }
  } else if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    if (field.value !== field.defaultValue) return field.value;
  } else if (field instanceof HTMLSelectElement) {
    // 初期値の印（defaultSelected）が付くのは、サーバーの描画だけ。画面の中の移動で作った欄は、印がないため変わっていないとみなす。
    if (Array.from(field.options).some((option) => option.defaultSelected && !option.selected)) return field.value;
  }
}

/**
 * 画面が動き始める（ハイドレーション）前に、フォームの欄へ入力された値を `adopt` に渡す。返す ref を form に付ける。
 * 1行・複数行の入力欄、ラジオボタン、1つだけ選ぶ選択欄を扱う（チェックボックスは扱わない）。
 * 初期値から変わっていない欄は渡さない（編集画面で、触れていない項目を変えないため）。
 * 空でない初期値を持つ textarea では、値を持つ state に `useEarlyText` も使う。
 *
 * React は動き始めるときに欄の値を変えないが、値を持つ state は初期値のままなので、次に描画し直したときに欄も初期値に戻る。
 * 描画し直す前に state へ取り込む必要があるため、`useEffect` ではなく `useLayoutEffect` を使う。
 */
export function useEarlyInput<Name extends string>(names: readonly Name[], adopt: (name: Name, value: string) => void) {
  const form = useRef<HTMLFormElement>(null);
  const adoptEntered = useEffectEvent(() => {
    for (const name of names) {
      const value = changedValue(form.current?.elements.namedItem(name));
      if (value !== undefined) adopt(name, value);
    }
  });
  useLayoutEffect(() => adoptEntered(), []);
  return form;
}

/**
 * textarea の値を持つ state。`id` は textarea の ID。画面が動き始めるときは、欄に入っている値から始める。`useEarlyInput` と一緒に使う。
 * 値を state で持たないフォームでは、最初の値だけを `defaultValue` に渡す（この場合は `useEarlyInput` は不要）。
 *
 * 空でない初期値を持つ textarea だけは、動き始める処理の中で React が state の値を書き込むため、`useEarlyInput` で読む前に入力が消える。
 * 後から値を戻しても、日本語の変換中の状態とカーソルの位置は戻らない。最初の描画から欄と同じ値にして、書き換えが起きないようにする。
 * 値によって表示が変わる欄に使うと、サーバーの描画と食い違うため使わない。
 */
export function useEarlyText(id: string, initial: string) {
  // 画面の中の移動で開いたときは、前の画面の欄を読まないよう初期値を使う。
  const started = useStarted();
  return useState(() => {
    if (started || typeof document === "undefined") return initial;
    const field = document.getElementById(id);
    return field instanceof HTMLTextAreaElement ? field.value : initial;
  });
}
