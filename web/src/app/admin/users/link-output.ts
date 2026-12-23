/** 設定用リンクをクリップボードへコピーする。コピーできたことを確認できたときだけ true を返す。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 作った文字列をファイルとして保存する。内容はブラウザーの中だけで扱う。 */
export function saveTextFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // 保存を始める前に無効にしないよう、少し待つ。
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
