/** E2Eで使うパスワード（secret.ts の `randomPassword`）と、設定用リンクのトークン。 */
const secretPattern = /kaze-[0-9a-f]{20}|(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
/** 期待値との違いを示す色付け。値の途中にも入る。 */
const colorPattern = /\u001b\[[0-9;]*m/g;

/** 秘密の値を伏せる。値があったときは、色付けも外す。 */
export function redact(text: string): string {
  const plain = text.replace(colorPattern, "");
  const redacted = plain.replace(secretPattern, "（省略）");
  return redacted === plain ? text : redacted;
}
