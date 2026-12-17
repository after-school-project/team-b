import { useState } from "react";

/**
 * 誤りのある欄にすでにフォーカスがあるとき（1行の入力欄から Enter で送信したとき）に、具体的なエラーをフォームの案内
 * （role="alert"）で伝えるための状態。focus() を呼んでもフォーカスは移らず、欄の説明が読み上げられない場合があるため。
 * フォーカスが移る場合は欄の説明が読み上げられるので、message は空にする。
 *
 * attempt は案内の key に使う。同じ誤りのまま Enter で送信し直したときも、案内を作り直して再び読み上げられるようにする。
 */
export function useFocusedFieldError() {
  const [state, setState] = useState({ message: "", attempt: 0 });
  /** フォーカスを移す前に、最初の誤りの欄とエラーを渡す。誤りがなければ引数を省く。 */
  function update(fieldId?: string, message?: string) {
    const focused = fieldId && document.activeElement?.id === fieldId ? message : undefined;
    setState(({ attempt }) => focused ? { message: focused, attempt: attempt + 1 } : { message: "", attempt });
  }
  return { ...state, update };
}
