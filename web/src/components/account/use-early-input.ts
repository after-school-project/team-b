import { useEffectEvent, useLayoutEffect, useRef } from "react";

/**
 * 画面が動き始める（ハイドレーション）前に、フォームの欄へ入力された値を `adopt` に渡す。返す ref を form に付ける。
 * React は動き始めるときに欄の値を変えないが、値を持つ state は空のままなので、次に描画し直したときに欄も空に戻る。
 * 描画し直す前に state へ取り込む必要があるため、`useEffect` ではなく `useLayoutEffect` を使う。
 */
export function useEarlyInput<Name extends string>(names: readonly Name[], adopt: (name: Name, value: string) => void) {
  const form = useRef<HTMLFormElement>(null);
  const adoptEntered = useEffectEvent(() => {
    for (const name of names) {
      const field = form.current?.elements.namedItem(name);
      if (field instanceof HTMLInputElement && field.value) adopt(name, field.value);
    }
  });
  useLayoutEffect(() => adoptEntered(), []);
  return form;
}
