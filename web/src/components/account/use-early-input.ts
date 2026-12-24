import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

type EditedText = Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd">;

/** 初期値から書き換えられている textarea の、値とカーソルの位置を読む。 */
function readEditedTextareas() {
  const edited = new WeakMap<HTMLTextAreaElement, EditedText>();
  if (typeof document === "undefined") return edited;
  for (const field of document.querySelectorAll("textarea")) {
    const { value, defaultValue, selectionStart, selectionEnd } = field;
    if (value !== defaultValue) edited.set(field, { value, selectionStart, selectionEnd });
  }
  return edited;
}

/** React が初期値に戻した textarea を、書き換えられていた値とカーソルの位置に戻す。 */
function restoreText(field: HTMLTextAreaElement, edited: WeakMap<HTMLTextAreaElement, EditedText>) {
  const text = edited.get(field);
  edited.delete(field);
  if (!text || field.value !== field.defaultValue) return;
  field.value = text.value;
  if (document.activeElement === field) field.setSelectionRange(text.selectionStart, text.selectionEnd);
}

/** 初期値から変わっている欄の値。変わっていなければ undefined。ラジオボタンは、選ばれている選択肢の値を返す。 */
function changedValue(field: Element | RadioNodeList | null | undefined) {
  if (field instanceof RadioNodeList) {
    for (const option of field) {
      if (option instanceof HTMLInputElement && option.checked && !option.defaultChecked) return option.value;
    }
  } else if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    if (field.value !== field.defaultValue) return field.value;
  }
}

/**
 * 画面が動き始める（ハイドレーション）前に、フォームの欄へ入力された値を `adopt` に渡す。返す ref を form に付ける。
 * 1行・複数行の入力欄とラジオボタンを扱う。初期値から変わっていない欄は渡さない（編集画面で、触れていない項目を変えないため）。
 *
 * React は動き始めるときに欄の値を変えないが、値を持つ state は初期値のままなので、次に描画し直したときに欄も初期値に戻る。
 * 描画し直す前に state へ取り込む必要があるため、`useEffect` ではなく `useLayoutEffect` を使う。
 * ただし、空でない初期値を持つ textarea だけは、動き始める処理の中で React が初期値に戻す。その前に値を読めるのは
 * フォームの最初の描画の間だけなので、そこで控えておく。画面の中の移動で開いたときは欄の要素が新しく作られ、控えた要素と一致しない。
 */
export function useEarlyInput<Name extends string>(names: readonly Name[], adopt: (name: Name, value: string) => void) {
  const form = useRef<HTMLFormElement>(null);
  const [edited] = useState(readEditedTextareas);
  const adoptEntered = useEffectEvent(() => {
    for (const name of names) {
      const field = form.current?.elements.namedItem(name);
      if (field instanceof HTMLTextAreaElement) restoreText(field, edited);
      const value = changedValue(field);
      if (value !== undefined) adopt(name, value);
    }
  });
  useLayoutEffect(() => adoptEntered(), []);
  return form;
}
