/**
 * ホームのヒーロー（GE-01）の昼・夜。docs/DESIGN.md §4.3。
 * 東京時間の18:00〜翌5:00は夜、5:00〜18:00は昼にする。利用者が選ぶ切り替えは置かず、時刻だけで決める。
 * サーバー（最初の表示）とブラウザー（開いたままの切り替え）の両方から使うため、ほかのモジュールを読み込まない。
 */
export type HeroLighting = "day" | "night";

/** 開いたままのときに時刻を確かめ直す間隔（§4.3。ウィンドウにフォーカスが戻ったときも確かめ直す）。 */
export const HERO_LIGHTING_RECHECK_MS = 30_000;

const NIGHT_FROM_HOUR = 18;
const DAY_FROM_HOUR = 5;

const tokyoHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", hourCycle: "h23" });

export function heroLightingAt(date: Date): HeroLighting {
  const hour = Number(tokyoHour.format(date));
  return hour >= NIGHT_FROM_HOUR || hour < DAY_FROM_HOUR ? "night" : "day";
}
