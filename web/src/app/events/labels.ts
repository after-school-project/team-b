import type { EventListItem } from "@/events/event-list";
import type { HoldingState } from "@/events/holding-state";
import type { StatusTone } from "@/components/ui";

export const holdingLabels = {
  scheduled: "開催予定", ended: "開催終了", cancelled: "開催中止",
} satisfies Record<HoldingState, string>;

/** 開催状態のラベルの色。色だけに頼らず、ラベルの文字でも伝える。 */
export const holdingTones = {
  scheduled: "info", ended: "neutral", cancelled: "danger",
} satisfies Record<HoldingState, StatusTone>;

export const formatLabels = {
  in_person: "対面", online: "オンライン", hybrid: "ハイブリッド",
} satisfies Record<EventListItem["format"], string>;

export const originLabels = {
  staff: "学校職員", student: "在校生", alumni: "卒業生",
} satisfies Record<EventListItem["originKind"], string>;

/** 一覧と詳細の間で引き継ぐ一覧の条件とページの位置（`cursor-pages`）。 */
export const listQueryKeys = ["q", "state", "sort", "limit", "cursor", "prev", "page"] as const;

const dateTime = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo",
});

export { htmlDateTime } from "@/app/html-date-time";

export function formatEventDateTime(value: string) {
  return dateTime.format(new Date(value));
}
