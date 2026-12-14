import type { ScreenSearchParams } from "@/auth/screen";

/** EV-04 の一覧条件とページの位置（`cursor-pages`）。詳細・申請詳細（EV-05）・編集へ移っても引き継ぎ、一覧へ戻るときに復元する。 */
export const myEventListKeys = ["state", "sort", "cursor", "prev", "page"] as const;

export function myEventListPosition(params: ScreenSearchParams): URLSearchParams {
  const position = new URLSearchParams();
  for (const key of myEventListKeys) {
    const value = params[key];
    if (typeof value === "string" && value) position.set(key, value);
  }
  return position;
}

function withQuery(path: string, query: URLSearchParams) {
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

/** EV-04・EV-05 の URL（画面遷移設計書 §2：`/me/events?event=[eventId]&request=[requestId]`）。 */
export function myEventHref(options: {
  eventId?: string;
  requestId?: string;
  requestCursor?: string;
} = {}, position?: URLSearchParams) {
  const query = new URLSearchParams(position);
  if (options.eventId) query.set("event", options.eventId);
  if (options.requestId) query.set("request", options.requestId);
  if (options.requestCursor) query.set("requestCursor", options.requestCursor);
  return withQuery("/me/events", query);
}

/**
 * EV-03 の URL。一覧条件を付け、キャンセル・保存後に EV-04 の同じ条件へ戻れるようにする。
 * `requestId` を付けると、その申請の申請中修正・却下後の再申請になる（指定しなければ公開後編集）。
 */
export function myEventEditHref(eventId: string, position?: URLSearchParams, requestId?: string) {
  const query = new URLSearchParams(position);
  if (requestId) query.set("request", requestId);
  return withQuery(`/me/events/${encodeURIComponent(eventId)}/edit`, query);
}
