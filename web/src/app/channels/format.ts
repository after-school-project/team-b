import type { ChannelCommentView, ChannelWriter } from "@/channels/views";

/**
 * チャンネル（CH-01・02）の日時と書き手の表示（docs/DESIGN.md §9.22）。どれも東京時間で示す。
 * 「今日」「6分前」などの基準の時刻 `now` は、サーバーの描画とブラウザーの描画で文字が食い違わないよう、ページが渡す。
 */

const timeZone = "Asia/Tokyo";
const dayMs = 24 * 60 * 60 * 1000;
/** 同じ書き手の続きの書き込みとみなす間隔。 */
const groupMs = 5 * 60 * 1000;

const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone });
const dayFormat = new Intl.DateTimeFormat("ja-JP", { month: "long", day: "numeric", weekday: "short", timeZone });
const fullDayFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric", month: "long", day: "numeric", weekday: "short", timeZone,
});
const clockFormat = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit", timeZone });
const fullFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short", timeZone });
const shortDateFormat = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", timeZone });
const shortFullDateFormat = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "numeric", day: "numeric", timeZone });

/** 東京の日付（2026-12-19）。日の区切りの判定に使う。 */
export function dayKey(value: string | Date): string {
  return dayKeyFormat.format(new Date(value));
}

function yesterdayKey(now: string): string {
  // 東京は夏時間がないため、24時間前は必ず前日になる。
  return dayKey(new Date(new Date(now).getTime() - dayMs));
}

/** 書き込みの区切りに出す日付：今日・昨日・12月11日(金)。年が違えば年も付ける。 */
export function dayHeading(value: string, now: string): string {
  const key = dayKey(value);
  if (key === dayKey(now)) return "今日";
  if (key === yesterdayKey(now)) return "昨日";
  return (key.slice(0, 4) === dayKey(now).slice(0, 4) ? dayFormat : fullDayFormat).format(new Date(value));
}

/** 一覧に出す最後の書き込みの時刻：たった今・6分前・3時間前・昨日・12/5。年が違えば年も付ける。 */
export function activityLabel(value: string, now: string): string {
  const elapsed = new Date(now).getTime() - new Date(value).getTime();
  if (elapsed < 60_000) return "たった今";
  if (elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)}分前`;
  if (elapsed < dayMs) return `${Math.floor(elapsed / (60 * 60_000))}時間前`;
  const key = dayKey(value);
  if (key === yesterdayKey(now)) return "昨日";
  return (key.slice(0, 4) === dayKey(now).slice(0, 4) ? shortDateFormat : shortFullDateFormat).format(new Date(value));
}

/** 書き込みの時刻：14:05 */
export function clockLabel(value: string): string {
  return clockFormat.format(new Date(value));
}

/** 日付と時刻：2026/12/11 14:05 */
export function fullLabel(value: string): string {
  return fullFormat.format(new Date(value));
}

/** 書き手の名前。匿名は、このチャンネルの中の記号だけを示す。 */
export function writerName(writer: ChannelWriter): string {
  return writer.anonymous ? `匿名#${writer.alias}` : writer.author.displayName;
}

/**
 * 直前の書き込みと同じ書き手が5分以内に続けて書いたか。続きは名前とアイコンを省いてまとめる。
 * 匿名と名前のある書き込みは、同じ人でもまとめない（まとめると匿名の書き手が分かってしまうため）。
 */
export function continuesGroup(previous: ChannelCommentView | undefined, comment: ChannelCommentView): boolean {
  const before = previous?.writer;
  const after = comment.writer;
  if (!previous || !before || !after) return false;
  const sameWriter = before.anonymous
    ? after.anonymous && before.alias === after.alias
    : !after.anonymous && before.author.userId === after.author.userId;
  return sameWriter && new Date(comment.createdAt).getTime() - new Date(previous.createdAt).getTime() <= groupMs;
}

export type TextPart = { text: string; href: string | null };

/** URL に含めない文字。空白・山かっこ・引用符と、日本語の文でURLの直後に続く句読点・かっこ。 */
const urlPattern = /https?:\/\/[^\s<>"「」『』（）【】、。，！？]+/gi;

/**
 * コメントの1行を、文字と HTTP・HTTPS のリンクに分ける。文の終わりの記号や、開きかっこのない閉じかっこはリンクに含めない。
 * URL として読めないものはリンクにしない。
 */
export function splitLinks(line: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of line.matchAll(urlPattern)) {
    let url = match[0];
    for (;;) {
      const last = url.at(-1)!;
      const unbalanced = last === ")" && url.split(")").length > url.split("(").length;
      if (!".,;:!?'".includes(last) && !unbalanced) break;
      url = url.slice(0, -1);
    }
    if (!URL.canParse(url) || new URL(url).hostname === "") continue;
    if (match.index > end) parts.push({ text: line.slice(end, match.index), href: null });
    parts.push({ text: url, href: url });
    end = match.index + url.length;
  }
  if (end < line.length) parts.push({ text: line.slice(end), href: null });
  return parts;
}
