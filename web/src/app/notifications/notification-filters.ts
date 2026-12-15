import { readCursorPosition, type CursorPageOptions } from "@/app/cursor-pages";
import type { ScreenSearchParams } from "@/auth/screen";

export type NotificationState = "all" | "unread";

/** 結果の見出しの ID。既読にした後とページ送りの後のフォーカス先。 */
export const notificationResultsId = "notification-results";

/** 絞り込みの選択肢。API の state の値と、画面のURL（「すべて」はクエリーなし）。 */
export const notificationStates: readonly { value: NotificationState; label: string; href: string }[] = [
  { value: "all", label: "すべて", href: "/notifications" },
  { value: "unread", label: "未読のみ", href: "/notifications?state=unread" },
];

/**
 * ページ送りの URL の扱い。ページ送りを入れる前の「次の20件を表示」は、すべてのページの URL に `cursor` だけを渡していたため、
 * `cursor` だけの URL は何ページ目か分からない位置として開く（お知らせ・イベントの一覧と同じ。docs/DESIGN.md §8.3）。
 */
export const notificationPageOptions: CursorPageOptions = { legacyCursorOnly: true };

/**
 * 画面のクエリーから、絞り込み（未指定・空欄は all）と今のページの位置を取り出す。
 * 定義していない state の値、同名の複数指定、組み合わせの合わないページの位置は形式の誤りとして扱う。ほかのクエリーは無視する。
 * `filters` はページ送りのリンクに残す条件で、既定値の all は入れない。
 */
export function readNotificationParams(searchParams: ScreenSearchParams) {
  const raw = searchParams.state;
  const value = typeof raw === "string" && raw.trim() !== "" ? raw : "all";
  const state: NotificationState = value === "unread" ? "unread" : "all";
  const { position, malformed: malformedPosition } = readCursorPosition(searchParams, notificationPageOptions);
  const malformed = malformedPosition || Array.isArray(raw) || (value !== "all" && value !== "unread");
  const filters = new URLSearchParams(state === "unread" ? { state } : {});
  return { state, filters, position, malformed };
}
