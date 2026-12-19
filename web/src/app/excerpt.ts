/** 削除の確認・通報に示す本文の冒頭。改行をまとめ、長い本文は省略する。 */
export function excerpt(body: string): string {
  const text = body.replace(/\s+/g, " ").trim();
  const characters = [...text];
  return characters.length > 60 ? `${characters.slice(0, 60).join("")}…` : text;
}
