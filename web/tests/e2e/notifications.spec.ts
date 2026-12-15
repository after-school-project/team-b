import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";
import {
  createAnswer, createAnswerNotification, createNotifications, createQuestions, hideResponse,
  makeNotificationsUnavailable, markNotificationsRead, removeNotifications, removeQuestions,
} from "./database";
import { canonicalOrigin, signIn } from "./session";

/**
 * 通知一覧（GE-06）とヘッダーの未読件数を実セッションで確認する（#17 ②）。
 * 準備手順は docs/development/quality-and-poc.md の「ホストでのE2E」を参照する。seed のパスワードを記録に残さないため、
 * トレースなどを無効にする。
 *
 * 通知は seed で通知を持たない卒業生（poc_a001）宛てに作り、テストごとに消す。同じ利用者の通知を作るテストが
 * 並行すると件数が変わるため、このファイルのテストは順に実行する。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });
test.describe.configure({ mode: "serial" });

const user = "poc_a001";
const headerLink = (page: Page) => page.getByRole("banner").getByRole("link", { name: /^通知/ });
const results = (page: Page) => page.getByRole("heading", { level: 2, name: /通知/ });
const pager = (page: Page) => page.getByRole("navigation", { name: "通知一覧のページ" });
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const list = (page: Page) => page.getByRole("region", { name: /通知/ }).getByRole("listitem");

/**
 * 本番ビルドは正規オリジン（HTTPS）からの更新だけを受け付ける。ローカルのHTTP実行では、既読の操作を
 * Cookie を含む元の要求ヘッダーのまま、正規オリジンで Playwright から送り直す（my-profile.spec.ts と同じ扱い）。
 */
async function signInWithCanonicalOrigin(page: Page, baseURL: string, username: string) {
  await signIn(page, baseURL, username);
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route("**/api/v1/notifications/*/read", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });
}

let marker: string;
test.beforeEach(() => {
  marker = `e2e-${randomUUID()}`;
});
test.afterEach(() => removeNotifications(marker));

test("AC-03 ヘッダーから一覧を開いても既読にならず、キーボードで既読にすると未読件数が減る", async ({ page, baseURL }) => {
  await createNotifications(user, marker, [
    { message: "新しい通知です。" },
    { message: "プロフィールが管理者により非表示になりました。\n理由：確認のため" },
    { message: "既読の通知です。", read: true },
  ]);
  await signInWithCanonicalOrigin(page, baseURL!, user);
  await page.goto("/");
  await expect(headerLink(page)).toHaveAccessibleName("通知（未読2件）");
  await headerLink(page).click();
  await expect(page).toHaveURL("/notifications");
  await expect(page.getByRole("heading", { level: 1, name: "通知" })).toBeVisible();
  await expect(headerLink(page)).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2, name: "通知 3件" })).toBeVisible();

  // 新しい順に並び、未読は「未読」の文字で示す。理由は省略せずに表示する。
  const items = list(page);
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("未読");
  await expect(items.nth(0)).toContainText("新しい通知です。");
  await expect(items.nth(1)).toContainText("理由：確認のため");
  await expect(items.nth(2)).toContainText("既読の通知です。");
  await expect(items.nth(2).getByText("未読", { exact: true })).toHaveCount(0);
  await expect(items.nth(2).getByRole("button", { name: "既読にする" })).toHaveCount(0);

  // 開いただけ・再読み込みしただけでは既読にならない。
  await page.reload();
  await expect(headerLink(page)).toHaveAccessibleName("通知（未読2件）");
  await expect(page.getByRole("button", { name: "既読にする" })).toHaveCount(2);

  const button = items.nth(0).getByRole("button", { name: "既読にする" });
  await expect(button).toHaveAccessibleDescription("新しい通知です。");
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "通知を既読にしました。" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "通知 3件" })).toBeFocused();
  await expect(headerLink(page)).toHaveAccessibleName("通知（未読1件）");
  await expect(items.nth(0).getByText("未読", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "既読にする" })).toHaveCount(1);

  // 再読み込みしても既読のまま。
  await page.reload();
  await expect(headerLink(page)).toHaveAccessibleName("通知（未読1件）");
  await expect(list(page).nth(0)).toContainText("新しい通知です。");
  await expect(list(page).nth(0).getByText("未読", { exact: true })).toHaveCount(0);
});

test("未読のみに絞り込め、既読にした通知は絞り込み後の一覧から外れる", async ({ page, baseURL }) => {
  await createNotifications(user, marker, [
    { message: "未読の通知A" }, { message: "既読の通知B", read: true }, { message: "未読の通知C" },
  ]);
  await signInWithCanonicalOrigin(page, baseURL!, user);
  await page.goto("/notifications");
  const filter = page.getByRole("navigation", { name: "表示する通知" });
  await expect(filter.getByRole("link", { name: "すべて" })).toHaveAttribute("aria-current", "page");
  await filter.getByRole("link", { name: "未読のみ" }).click();
  await expect(page).toHaveURL("/notifications?state=unread");
  await expect(filter.getByRole("link", { name: "未読のみ" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2, name: "未読の通知 2件" })).toBeVisible();
  await expect(list(page)).toHaveText([/未読の通知A/, /未読の通知C/]);

  await list(page).filter({ hasText: "未読の通知A" }).getByRole("button", { name: "既読にする" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "未読の通知 1件" })).toBeFocused();
  await expect(list(page)).toHaveText([/未読の通知C/]);
  await list(page).getByRole("button", { name: "既読にする" }).click();
  await expect(page.getByText("未読の通知はありません。")).toBeVisible();
  // 一覧が空になっても、成功の案内とフォーカスを残す。
  await expect(page.getByRole("status").filter({ hasText: "通知を既読にしました。" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "未読の通知 0件" })).toBeFocused();
  await expect(headerLink(page)).toHaveAccessibleName("通知");
});

test("スマートフォンの幅でも横にはみ出さず、既読にできる", async ({ page, baseURL }) => {
  await createNotifications(user, marker, [
    { message: `とても長い理由の通知です。\n理由：${"確認のため".repeat(40)}` },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await signInWithCanonicalOrigin(page, baseURL!, user);
  await page.goto("/notifications");
  await expect(headerLink(page)).toBeVisible();
  const button = list(page).getByRole("button", { name: "既読にする" });
  await expect(button).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  // 見た目は高さ36px（小さいサイズ。docs/DESIGN.md §8.1）で、押せる範囲は上下に広げて44pxを保つ。行のリンクより手前にある。
  const hits = await button.evaluate((element) => {
    element.scrollIntoView({ block: "center" });
    const { left, top, bottom, width } = element.getBoundingClientRect();
    return [top - 3.5, bottom + 3.5].map((y) => document.elementFromPoint(left + width / 2, y) === element);
  });
  expect(hits).toEqual([true, true]);
  await button.click();
  // 既読の確定（案内とボタンの消去、ヘッダーの件数）を待つ。
  await expect(page.getByRole("status").filter({ hasText: "通知を既読にしました。" })).toBeVisible();
  await expect(page).toHaveURL("/notifications");
  await expect(list(page).getByText("未読", { exact: true })).toHaveCount(0);
  await expect(list(page).getByRole("button", { name: "既読にする" })).toHaveCount(0);
  await expect(headerLink(page)).toHaveAccessibleName("通知");
});

test("AC-04 停止中の利用者は通知一覧を開けず、通知の内容を表示しない", async ({ page, baseURL }) => {
  await createNotifications("poc_suspended", marker, [{ message: "停止中の利用者宛ての通知" }]);
  await signIn(page, baseURL!, "poc_suspended");
  await page.goto("/notifications");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText("停止中の利用者宛ての通知")).toHaveCount(0);
  const response = await page.request.get("/api/v1/notifications/unread-count");
  expect(response.status()).toBe(403);
});

test("ホームの「最新の通知」の行から、サーバーが確認した遷移先へ移動し、開いただけでは既読にしない（GE-01）", async ({ page, baseURL }) => {
  await createNotifications(user, marker, [
    { message: "プロフィールが管理者により非表示になりました。\n理由：確認のため" },
    { message: "既読の通知です。", read: true },
  ]);
  await signInWithCanonicalOrigin(page, baseURL!, user);
  await page.goto("/");
  const region = page.getByRole("region", { name: "最新の通知", exact: true });
  await expect(region.getByText(/^未読\s*1件$/)).toBeVisible();
  // ホームには既読にする操作と「対象を表示する」を置かない（docs/DESIGN.md §9.2）。
  await expect(region.getByRole("button", { name: "既読にする" })).toHaveCount(0);
  await expect(region.getByRole("button", { name: "対象を表示する" })).toHaveCount(0);
  const rows = region.getByRole("listitem");
  await expect(rows.nth(0)).toContainText("未読");
  await expect(rows.nth(0)).toContainText("理由：確認のため");

  let checks = 0;
  page.on("request", (request) => {
    if (/\/api\/v1\/notifications\/[^/]+\/target$/.test(new URL(request.url()).pathname)) checks += 1;
  });
  const open = rows.nth(0).getByRole("button", { name: "プロフィールが管理者により非表示になりました。" });
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/me/profile");
  expect(checks).toBe(1);
  await expect(headerLink(page)).toHaveAccessibleName("通知（未読1件）");
});

test("ホームの「最新の通知」の行で対象を開けなくなっていたら、移動せずに案内し、その通知の見出しへフォーカスを移す", async ({ page, baseURL }) => {
  await createNotifications(user, marker, [{ message: "プロフィールが管理者により非表示になりました。" }]);
  await signInWithCanonicalOrigin(page, baseURL!, user);
  await page.route("**/api/v1/notifications/*/target", (route) => route.fulfill({
    status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found" } }),
  }));
  await page.goto("/");
  const row = page.getByRole("region", { name: "最新の通知", exact: true }).getByRole("listitem").first();
  const open = row.getByRole("button", { name: "プロフィールが管理者により非表示になりました。" });
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(row.getByRole("alert")).toHaveText("この通知を表示できなくなりました。一覧を更新しました。");
  await expect(page).toHaveURL("/");
  await expect(row.getByRole("heading", { level: 3 })).toBeFocused();
  await expect(headerLink(page)).toHaveAccessibleName("通知（未読1件）");
});

test("AC-05 行を押すと、サーバーが確認した遷移先へ移動し、開いただけでは既読にしない", async ({ page, baseURL }) => {
  await createNotifications(user, marker, [{ message: "プロフィールが管理者により非表示になりました。\n理由：確認のため" }]);
  await signInWithCanonicalOrigin(page, baseURL!, user);
  await page.goto("/notifications");
  const row = list(page).first();
  const open = row.getByRole("button", { name: "プロフィールが管理者により非表示になりました。" });
  await expect(page.getByRole("button", { name: "対象を表示する" })).toHaveCount(0);
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/me/profile");
  await expect(headerLink(page)).toHaveAccessibleName("通知（未読1件）");

  // 文面だけでなく、行のどこを押しても開ける。
  await page.goto("/notifications");
  await row.click({ position: { x: 4, y: 4 } });
  await expect(page).toHaveURL("/me/profile");
});

test("一覧を表示した後に対象が非表示になった通知は、移動せずにその行で案内し、通知の見出しへフォーカスを移す", async ({ page, baseURL }) => {
  const questionMarker = `e2e-notification-${marker}`;
  const message = "質問に回答が付きました。";
  try {
    const [questionId] = await createQuestions(questionMarker, [{ title: "通知の対象の質問" }]);
    const responseId = await createAnswer(questionId, "poc_s001", "通知の対象の回答");
    await createAnswerNotification(user, marker, responseId, message);
    await signInWithCanonicalOrigin(page, baseURL!, user);
    await page.goto("/notifications");
    const row = list(page).first();
    const open = row.getByRole("button", { name: message });
    await expect(open).toBeVisible();

    await hideResponse(responseId);
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("alert")).toHaveText("通知の対象は非表示になっています。");
    await expect(page).toHaveURL("/notifications");
    // 再取得で行のリンクはなくなり、フォーカスは通知の見出しに残る。同じ案内を重ねない。
    await expect(open).toHaveCount(0);
    await expect(row.getByRole("heading", { level: 3, name: message })).toBeFocused();
    await expect(row.getByText("通知の対象は非表示になっています。")).toHaveCount(1);
    await expect(headerLink(page)).toHaveAccessibleName("通知（未読1件）");
    // 開けない通知も既読にできる。
    await row.getByRole("button", { name: "既読にする" }).click();
    await expect(results(page)).toBeFocused();
  } finally {
    await removeQuestions(questionMarker);
  }
});

for (const path of ["/notifications", "/"]) {
  test(`${path} で対象を見る資格を失った通知を押すと、案内を一度だけ示し、通知の見出しへフォーカスを移す`, async ({ page, baseURL }) => {
    const message = "プロフィールが管理者により非表示になりました。";
    const note = "この通知の対象は、現在の権限では表示できません。";
    await createNotifications(user, marker, [{ message }]);
    await signInWithCanonicalOrigin(page, baseURL!, user);
    await page.goto(path);
    const row = list(page).first();
    const open = row.getByRole("button", { name: message });
    await expect(open).toBeVisible();
    await makeNotificationsUnavailable(marker, "poc_s001");
    await open.focus();
    await page.keyboard.press("Enter");
    // 再取得で文面も同じ案内に置き換わる。見出しをエラーの表示にし、文言を重ねない。
    await expect(row.getByRole("heading", { level: 3, name: note })).toBeFocused();
    await expect(open).toHaveCount(0);
    await expect(row.getByText(note)).toHaveCount(1);
    await expect(row.getByText(note)).toHaveCSS("color", "rgb(180, 35, 24)");
    await expect(page).toHaveURL(path);
  });
}

test("既読にできなかったときは、その行で案内し、ボタンのフォーカスを保ったまま押し直せる", async ({ page, baseURL }) => {
  await createNotifications(user, marker, [{ message: "再試行を確認する通知です。" }]);
  await signInWithCanonicalOrigin(page, baseURL!, user);
  const failure = (route: Route) => route.abort();
  await page.route("**/api/v1/notifications/*/read", failure);
  await page.goto("/notifications");
  const row = list(page).first();
  const button = row.getByRole("button", { name: "既読にする" });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(row.getByRole("alert")).toBeVisible();
  await expect(button).toBeFocused();
  await expect(row.getByText("未読", { exact: true })).toBeVisible();

  await page.unroute("**/api/v1/notifications/*/read", failure);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "通知を既読にしました。" })).toBeVisible();
  await expect(row.getByRole("alert")).toHaveCount(0);
});

test("「すべて」「未読のみ」のどちらでも、タブを保ったまま前後のページへ移れる", async ({ page, baseURL }) => {
  await createNotifications(user, marker, [
    ...Array.from({ length: 41 }, (_, index) => ({ message: `未読の通知${index + 1}番` })),
    { message: "既読の通知", read: true },
  ]);
  await signInWithCanonicalOrigin(page, baseURL!, user);
  for (const { path, query, total, last } of [
    { path: "/notifications", query: "", total: 42, last: 2 },
    { path: "/notifications?state=unread", query: "state=unread&", total: 41, last: 1 },
  ]) {
    await page.goto(path);
    await expect(list(page)).toHaveCount(20);
    await expect(pager(page)).toContainText(`全${total}件中 1〜20件目`);
    await pager(page).getByRole("link", { name: /^次へ/ }).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/notifications\\?${query}cursor=[^&]+&page=2$`));
    await expect(results(page)).toBeFocused();
    await expect(pager(page)).toContainText(`全${total}件中 21〜40件目`);
    await expect(list(page).first()).toContainText("未読の通知21番");
    await pager(page).getByRole("link", { name: /^次へ/ }).click();
    await expect(pager(page)).toContainText(`全${total}件中 41〜${total}件目`);
    await expect(list(page)).toHaveCount(last);
    await expect(pager(page).getByRole("link", { name: /^次へ/ })).toHaveCount(0);
    await pager(page).getByRole("link", { name: /^前へ/ }).click();
    await expect(pager(page)).toContainText(`全${total}件中 21〜40件目`);
    await pager(page).getByRole("link", { name: /^前へ/ }).click();
    await expect(page).toHaveURL(path);
    await expect(results(page)).toBeFocused();
  }

  // ページ送りを入れる前の URL（cursor だけ）は、何ページ目か分からない位置として、取得した続きを表示する。
  await pager(page).getByRole("link", { name: /^次へ/ }).click();
  await expect(pager(page)).toContainText("全41件中 21〜40件目");
  const cursor = new URL(page.url()).searchParams.get("cursor")!;
  await page.goto(`/notifications?${new URLSearchParams({ state: "unread", cursor })}`);
  await expect(pager(page)).toContainText("全41件のうち、続きの20件");
  await expect(pager(page).getByRole("link", { name: "最初のページへ" })).toHaveAttribute("href", "/notifications?state=unread");
});

test("「未読のみ」の続きのページの通知をすべて既読にすると、最初のページへ案内する", async ({ page, baseURL }) => {
  await createNotifications(user, marker, Array.from({ length: 21 }, (_, index) => ({ message: `未読の通知${index + 1}番` })));
  await signInWithCanonicalOrigin(page, baseURL!, user);
  await page.goto("/notifications?state=unread");
  await pager(page).getByRole("link", { name: /^次へ/ }).click();
  await expect(list(page)).toHaveCount(1);
  await list(page).getByRole("button", { name: "既読にする" }).click();
  await expect(pager(page)).toContainText("一覧が変わったため、この続きに表示できる通知はありません。");
  await expect(page.getByRole("status").filter({ hasText: "通知を既読にしました。" })).toBeVisible();
  await expect(page.getByText("未読の通知はありません。")).toHaveCount(0);
  await pager(page).getByRole("link", { name: "最初のページを表示" }).click();
  await expect(page).toHaveURL("/notifications?state=unread");
  await expect(list(page)).toHaveCount(20);
});

test("「未読のみ」の続きのページを開いている間に未読がなくなったら、空の表示を重ねず、最初のページへ案内する", async ({ page, baseURL }) => {
  await createNotifications(user, marker, Array.from({ length: 21 }, (_, index) => ({ message: `未読の通知${index + 1}番` })));
  await signInWithCanonicalOrigin(page, baseURL!, user);
  await page.goto("/notifications?state=unread");
  await pager(page).getByRole("link", { name: /^次へ/ }).click();
  await expect(list(page)).toHaveCount(1);
  await markNotificationsRead(marker);
  await page.reload();
  await expect(pager(page)).toContainText("一覧が変わったため、この続きに表示できる通知はありません。");
  await expect(page.getByText("未読の通知はありません。")).toHaveCount(0);
  await pager(page).getByRole("link", { name: "最初のページを表示" }).click();
  await expect(page).toHaveURL("/notifications?state=unread");
  await expect(page.getByText("未読の通知はありません。")).toBeVisible();
  await expect(pager(page)).toHaveCount(0);
});

test("条件の誤りと期限切れのカーソルは、結果を出さずに案内する", async ({ page, baseURL }) => {
  await signInWithCanonicalOrigin(page, baseURL!, user);
  const alert = page.getByRole("main").getByRole("alert");
  await page.goto("/notifications?state=read");
  await expect(alert).toContainText("表示する通知の条件を確認してください。");
  await expect(alert.getByRole("link", { name: "最初のページを表示する" })).toHaveAttribute("href", "/notifications");
  await page.goto("/notifications?state=unread&cursor=broken");
  await expect(alert).toContainText("通知の続きを表示できませんでした。最初のページから表示し直してください。");
  await expect(alert.getByRole("link", { name: "最初のページを表示する" })).toHaveAttribute("href", "/notifications?state=unread");
});

for (const width of [320, 375, 1280]) {
  test(`幅${width}pxで、行・案内・ページ送りが横にはみ出さない`, async ({ page, baseURL }) => {
    await createNotifications(user, marker, [
      { message: `長い理由の通知です。\n理由：${"a".repeat(120)}` },
      ...Array.from({ length: 20 }, (_, index) => ({ message: `通知${index + 1}番`, read: index % 2 === 0 })),
    ]);
    await page.setViewportSize({ width, height: 812 });
    await signInWithCanonicalOrigin(page, baseURL!, user);
    await page.goto("/notifications");
    await expect(pager(page)).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
    await list(page).first().getByRole("button", { name: "既読にする" }).click();
    await expect(page.getByRole("status").filter({ hasText: "通知を既読にしました。" })).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
    await page.goto("/notifications?state=read");
    expect(await fitsWidth(page)).toBe(true);
  });
}
