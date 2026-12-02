import { canEnterAdmin, type AccessReader, type Viewer } from "@/auth/access";
import { listEvents, parseEventQuery, type EventListItem } from "@/events/event-list";
import { parsePublicNoticeQuery, searchNotices, type NoticeListItem } from "@/notices/notices";
import {
  countUnreadNotifications, listNotificationEntries, parseNotificationQuery, toNotificationView,
  type NotificationListEntry, type NotificationView,
} from "@/notifications/notifications";
import { parseQuestionQuery, searchQuestions, type QuestionListItem } from "@/qa/questions";

/**
 * ホーム（GE-01、API-COM-02）。Issue #18。
 *
 * 4領域は、それぞれの一覧（API-QA-02・API-NO-01・API-EV-01・API-NT-01）と同じ関数・同じ公開条件で先頭の5件を取得する。
 * ホーム専用の取得条件を持たないため、非公開版・非表示・削除済み・他人の通知などは各一覧と同じく含まれない。
 * 並び順は画面遷移・状態遷移設計書 3節（同時刻はIDで固定）。
 *
 * - Q&A：作成日時の新しい順
 * - お知らせ：初回公開日時の新しい順
 * - イベント：開催予定（開催中で終了していないものを含む）を開始日時の早い順
 * - 通知：受信者本人の通知を受信日時の新しい順
 *
 * 停止中・利用準備中の利用者は、API・画面の共通の入口で拒否するため、この関数には到達しない。
 */

/** 各領域に表示する件数（DES-03）。 */
export const HOME_SECTION_LIMIT = 5;

/** API設計書 §5 Home。 */
export type Home = {
  questions: QuestionListItem[];
  notices: NoticeListItem[];
  events: EventListItem[];
  notifications: NotificationView[];
  unreadNotificationCount: number;
  navigation: { canEnterAdmin: boolean };
};

/** ホームの画面向け。通知には、通知一覧の画面と同じく画面向けの情報（`screenPending`）を残す。 */
export type HomeEntries = Omit<Home, "notifications"> & { notifications: NotificationListEntry[] };

function listUrl(query: Record<string, string>): URL {
  return new URL(`http://app/?${new URLSearchParams({ ...query, limit: String(HOME_SECTION_LIMIT) })}`);
}

/**
 * ホームの4領域・未読件数・管理導線の可否を読む。4領域と件数の整合のため、呼び出し側で読み取り専用の
 * repeatable read トランザクションを開いて渡す。`referenceTime` はイベントの開催状態の判定に使う。
 */
export async function readHomeEntries(reader: AccessReader, viewer: Viewer, referenceTime: Date): Promise<HomeEntries> {
  // 同じトランザクションの問い合わせは同じ接続で順に実行されるため、並列にせず順に読む。
  const questions = await searchQuestions(reader, viewer, parseQuestionQuery(listUrl({})));
  const notices = await searchNotices(reader, viewer, parsePublicNoticeQuery(listUrl({})));
  const events = await listEvents(
    reader, viewer, parseEventQuery(listUrl({ state: "scheduled", sort: "starts_asc" })), referenceTime,
  );
  const notifications = await listNotificationEntries(reader, viewer, parseNotificationQuery(listUrl({})));
  const unreadNotificationCount = await countUnreadNotifications(reader, viewer);
  return {
    questions: questions.data.items,
    notices: notices.data.items,
    events: events.data.items,
    notifications: notifications.data.items,
    unreadNotificationCount,
    navigation: { canEnterAdmin: canEnterAdmin(viewer) },
  };
}

/** API-COM-02 の応答。通知は API設計書の NotificationView の項目だけにする。 */
export async function readHome(reader: AccessReader, viewer: Viewer, referenceTime: Date): Promise<Home> {
  const entries = await readHomeEntries(reader, viewer, referenceTime);
  return { ...entries, notifications: entries.notifications.map(toNotificationView) };
}
