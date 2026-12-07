/** 有効なクラス名だけを空白でつなぐ。 */
export function cx(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}
