import type { EventListItem } from "@/events/event-list";
import type { HoldingState } from "@/events/holding-state";

export const holdingLabels = {
  scheduled: "開催予定", ended: "開催終了", cancelled: "開催中止",
} satisfies Record<HoldingState, string>;

export const formatLabels = {
  in_person: "対面", online: "オンライン", hybrid: "ハイブリッド",
} satisfies Record<EventListItem["format"], string>;

export const originLabels = {
  staff: "学校職員", student: "在校生", alumni: "卒業生",
} satisfies Record<EventListItem["originKind"], string>;

/** 一覧と詳細の間で引き継ぐ一覧の条件。 */
export const listQueryKeys = ["q", "state", "sort", "limit", "cursor"] as const;

const dateTime =new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo",
});

/**
 * `<time datetime>` 用の値。HTML の日時は小数秒が3桁までのため、API のマイクロ秒精度の値をミリ秒に丸める。
 * 表示・判定には使わない。
 */
export function htmlDateTime(value: string) {
  return new Date(value).toISOString();
}

export function formatEventDateTime(value: string) {
  return dateTime.format(new Date(value));
}
