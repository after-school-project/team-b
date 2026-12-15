import type { NotificationListEntry } from "@/notifications/notifications";
import { NotificationRow, NotificationRows } from "./notifications/notification-row";

/**
 * ホーム（GE-01）の「最新の通知」（docs/DESIGN.md §9.2）。Q&A・お知らせと同じ行の一覧にし、行を押すと対象を開く。
 * 既読にする操作は通知一覧（GE-06）だけに置き、ホームでは開いただけで既読にしない。
 * 行の形は通知一覧と共有する（`NotificationRow`）。
 */
export function HomeNotifications({ items }: { items: NotificationListEntry[] }) {
  return (
    <NotificationRows>
      {items.map((notification) => (
        <NotificationRow key={notification.id} notification={notification} read={notification.readAt !== null} />
      ))}
    </NotificationRows>
  );
}
