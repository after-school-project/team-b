/*
 * ホーム（GE-01）の日付の表示（docs/DESIGN.md §8.3・§9.2）。どれも東京時間で示す。
 * `<time datetime>` の値は htmlDateTime を使い、ここの表示用の文字は判定に使わない。
 */

const timeZone = "Asia/Tokyo";

const partsFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", timeZone,
});
const timeFormat = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit", timeZone });
const eventDateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric", month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", timeZone,
});

function tokyoParts(value: string) {
  const parts = partsFormat.formatToParts(new Date(value));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day"), weekday: get("weekday") };
}

/** 行の左の列の日付：2026.12.07 */
export function formatDotDate(value: string): string {
  const { year, month, day } = tokyoParts(value);
  return `${year}.${month}.${day}`;
}

/** 時刻：10:24 */
export function formatTime(value: string): string {
  return timeFormat.format(new Date(value));
}

/** イベントのカードの大きな日付：12.18 と FRI（装飾。読み上げは formatEventFullDateTime の文字で伝える）。 */
export function formatEventStamp(value: string): { date: string; weekday: string } {
  const { month, day, weekday } = tokyoParts(value);
  return { date: `${month}.${day}`, weekday: weekday.toUpperCase() };
}

/** イベントの開催日時：2026年12月18日(金) 18:30 */
export function formatEventFullDateTime(value: string): string {
  return eventDateTimeFormat.format(new Date(value));
}
