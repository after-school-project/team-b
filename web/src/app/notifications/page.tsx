import type { Metadata } from "next";
import Link from "next/link";
import { ApiError, type PageInfo } from "@/api/response";
import { cursorPageHrefs } from "@/app/cursor-pages";
import listStyles from "@/app/me/questions/page.module.css";
import { ResultsFocus } from "@/app/results-focus";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { listNotificationEntries, parseNotificationQuery, type NotificationListEntry } from "@/notifications/notifications";
import { notificationPageOptions, notificationResultsId, notificationStates, readNotificationParams } from "./notification-filters";
import { NotificationResults } from "./notification-results";

export const metadata: Metadata = { title: "通知" };

type ListResult =
  | { kind: "ok"; items: NotificationListEntry[]; page: PageInfo }
  | { kind: "invalid"; message: string; cursorExpired?: true };

/** 結果を出せないときの案内の ID。ページ送りの後のフォーカス先。 */
const resultErrorId = "notification-results-error";

/**
 * GE-06 通知一覧（docs/DESIGN.md §9.10）。受信者本人の通知を新しい順に表示し、タブで未読だけに絞り込める。
 * 一覧を開いただけでは既読にしない。既読にするのは「既読にする」の操作だけ（API-NT-03）。
 * 停止中の利用者は、共通の入口（`requireAppScreen`）で停止案内へ送り、通知を読まない。
 * 一覧の取得はカーソル方式のまま、何ページ目かと前のページのカーソルを URL に持ってページ送りを出す（`cursor-pages`）。
 */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const resolved = await searchParams;
  const { viewer, shell } = await requireAppScreen("/notifications", resolved);
  const { state, filters, position, malformed } = readNotificationParams(resolved);

  let result: ListResult;
  if (malformed) {
    result = { kind: "invalid", message: "表示する通知の条件を確認してください。" };
  } else {
    const query = new URLSearchParams(filters);
    if (position.cursor) query.set("cursor", position.cursor);
    try {
      const { data, page } = await readForScreen(async (db) =>
        listNotificationEntries(db, viewer, parseNotificationQuery(new URL(`http://app/notifications?${query}`))));
      result = { kind: "ok", items: data.items, page };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      result = error.code === "INVALID_CURSOR"
        ? { kind: "invalid", message: "通知の続きを表示できませんでした。最初のページから表示し直してください。", cursorExpired: true }
        : { kind: "invalid", message: "表示する通知の条件を確認してください。" };
    }
  }

  const hrefs = cursorPageHrefs("/notifications", filters, position,
    result.kind === "ok" ? result.page.nextCursor : null, notificationPageOptions);

  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="FOR YOU" title="通知"
        description="あなた宛ての通知を新しい順に表示します。一覧を開いただけでは既読になりません。" />

      <div className={listStyles.page}>
        <nav className={listStyles.kinds} aria-label="表示する通知">
          <ul>
            {notificationStates.map((option) => (
              <li key={option.value}>
                <Link href={option.href} aria-current={!malformed && option.value === state ? "page" : undefined}>
                  {option.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {result.kind === "invalid" ? (
          <div id={resultErrorId} className={listStyles.error} role="alert" tabIndex={-1}>
            <p>{result.message}</p>
            <Link href={result.cursorExpired ? hrefs.firstHref : "/notifications"}>最初のページを表示する</Link>
          </div>
        ) : (
          // 絞り込み・ページが変わったら、既読の案内を残さないよう作り直す。
          <NotificationResults key={`${state}:${position.cursor ?? ""}`} items={result.items} page={result.page} state={state}
            pageNumber={position.page} firstPageHref={hrefs.firstHref} prevPageHref={hrefs.prevHref} nextPageHref={hrefs.nextHref} />
        )}
      </div>
      {/* サーバーで描画するたびに作り直し、ページ送りの後なら結果の見出しなどへフォーカスを移す。 */}
      <ResultsFocus key={crypto.randomUUID()} targetId={result.kind === "invalid" ? resultErrorId : notificationResultsId} />
    </AppShell>
  );
}
