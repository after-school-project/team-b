import { expect, test } from "@playwright/test";
import { createEvents, removeEvents } from "./database";
import { routeFormSignIn, signIn } from "./session";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("イベント一覧をモバイル幅でキーボード操作できる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, baseURL!, "poc_s002");
  await page.goto("/");
  const menu = page.getByRole("button", { name: /^(メニュー|閉じる)$/ });
  await expect(async () => {
    if (await menu.getAttribute("aria-expanded") === "false") await menu.press("Enter");
    await expect(menu).toHaveAttribute("aria-expanded", "true", { timeout: 500 });
  }).toPass({ timeout: 10000 });
  const nav = page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "イベント", exact: true });
  await nav.press("Enter");
  await expect(page).toHaveURL("/events");

  const search = page.getByRole("textbox", { name: "キーワード" });
  await search.fill("交流会");
  await search.press("Tab");
  await expect(page.getByRole("combobox", { name: "開催状態" })).toBeFocused();
  await page.keyboard.press("Tab");
  const sort = page.getByRole("combobox", { name: "並び順" });
  await expect(sort).toBeFocused();
  await sort.selectOption("starts_asc");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "検索する" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/sort=starts_asc/);
  await expect(page.getByRole("heading", { name: "学校と卒業生の交流会" })).toBeVisible();
  await expect(page.getByText("在校生の制作もくもく会")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole("combobox", { name: "開催状態" }).selectOption("cancelled");
  await page.getByRole("button", { name: "検索する" }).press("Enter");
  await expect(page.getByText("条件に合うイベントはありません。")).toBeVisible();
});

test("未ログインの一覧アクセスは検索条件付きでログインへ戻す", async ({ page }) => {
  await page.goto("/events?state=ended");
  await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("returnTo") === "/events?state=ended");
});

test("共通ナビからイベント一覧を開き直すと未送信の入力と絞り込みをリセットする", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  // 並列実行中に他のテストが作る中止イベントに影響されないよう、シードのイベントに絞る。
  await page.goto("/events?q=" + encodeURIComponent("交流会") + "&state=cancelled");
  const keyword = page.getByRole("textbox", { name: "キーワード" });
  const state = page.getByRole("combobox", { name: "開催状態" });
  await expect(keyword).toHaveValue("交流会");
  await expect(state).toHaveValue("cancelled");
  await expect(page.getByText("条件に合うイベントはありません。")).toBeVisible();
  await keyword.fill("未送信");
  await page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "イベント", exact: true }).click();
  await expect(page).toHaveURL("/events");
  await expect(page.getByRole("heading", { name: "学校と卒業生の交流会" })).toBeVisible();
  await expect(keyword).toHaveValue("");
  await expect(state).toHaveValue("all");
});

test("キーワードの文字数超過だけを入力欄に案内する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  const keyword = page.getByRole("textbox", { name: "キーワード" });
  const lengthError = page.getByText("キーワードは100文字以内で入力してください。", { exact: true });
  for (const query of ["limit=0", "state=invalid", "q=" + "a".repeat(100) + "&limit=0"]) {
    await page.goto("/events?" + query);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("検索条件を確認してください。");
    await expect(lengthError).toHaveCount(0);
  }
  const query = new URLSearchParams({ q: "あ".repeat(101) });
  await page.goto("/events?" + query);
  await expect(lengthError).toBeVisible();
  await expect(keyword).toHaveAttribute("aria-invalid", "true");
  await expect(keyword).toHaveAccessibleDescription("キーワードは100文字以内で入力してください。");
});

test("一覧から詳細を開き、キーボードで一覧の条件へ戻れる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, baseURL!, "poc_s002");
  await page.goto("/events?q=" + encodeURIComponent("交流会") + "&sort=starts_asc");
  await page.getByRole("link", { name: "学校と卒業生の交流会" }).press("Enter");
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?q=/);
  await expect(page.getByRole("heading", { level: 1, name: "学校と卒業生の交流会" })).toBeVisible();
  await expect(page.getByText("開催予定", { exact: true })).toBeVisible();
  await expect(page.getByText("実習室A（架空）")).toBeVisible();
  await expect(page.getByText("在校生と卒業生で最近の制作について話します。")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("navigation", { name: "パンくず" }).getByRole("link", { name: "イベント" }).press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === "/events"
    && url.searchParams.get("q") === "交流会" && url.searchParams.get("sort") === "starts_asc");
});

test("AC-01 終了・中止イベントの詳細に状態と外部リンクの注意を表示し、存在しない詳細は404にする", async ({ page, baseURL }) => {
  const marker = `e2e-event-${Date.now()}`;
  const [ended, cancelled] = await createEvents(marker, [
    { title: "終了済み", ended: true, externalUrl: "https://example.com/ended" },
    { title: "中止", cancellationReason: "会場の都合", externalUrl: "https://example.com/cancelled" },
  ]);
  try {
    await signIn(page, baseURL!, "poc_s002");
    await page.goto(`/events/${ended}`);
    await expect(page.getByText("開催終了", { exact: true })).toBeVisible();
    await expect(page.getByText("このイベントは開催終了しました。")).toBeVisible();
    const endedLink = page.getByRole("link", { name: "https://example.com/ended" });
    await expect(endedLink).toHaveAttribute("rel", "noopener noreferrer");
    await expect(endedLink).toHaveAccessibleDescription(/開催終了のイベントです。/);
    // datetime は HTML の日時の形式（小数秒は3桁まで）にする。終了日時は500マイクロ秒の端数を持つ（createEvents）。
    const datetimes = await page.getByRole("main").locator("time").evaluateAll(
      (items) => items.map((item) => item.getAttribute("datetime")),
    );
    expect(datetimes).toHaveLength(2);
    for (const value of datetimes) expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    await page.goto(`/events/${cancelled}`);
    await expect(page.getByRole("heading", { name: "このイベントは開催中止になりました" })).toBeVisible();
    await expect(page.getByText("中止理由：会場の都合")).toBeVisible();
    await expect(page.getByRole("link", { name: "https://example.com/cancelled" }))
      .toHaveAccessibleDescription(/開催中止のイベントです。/);

    const missing = await page.goto("/events/00000000-0000-4000-8000-000000000000");
    expect(missing?.status()).toBe(404);
  } finally {
    await removeEvents(marker);
  }
});

test("未ログインで詳細を開くと戻り先付きでログインへ移り、ログイン後にその詳細へ戻る", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  await page.goto("/events?q=" + encodeURIComponent("交流会"));
  await page.getByRole("link", { name: "学校と卒業生の交流会" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "学校と卒業生の交流会" })).toBeVisible();
  const detail = new URL(page.url());
  const path = `${detail.pathname}?state=ended&sort=starts_asc`;

  await page.context().clearCookies();
  await page.goto(path);
  await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("returnTo") === path);

  // フォームを送信し、ログイン成功後の遷移で戻り先へ戻ることを確認する。
  await routeFormSignIn(page, baseURL!, "poc_s002");
  await page.getByLabel("ログインID").fill("poc_s002");
  await page.getByLabel("パスワード").fill("dummy-password-for-e2e");
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { level: 1, name: "学校と卒業生の交流会" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "パンくず" }).getByRole("link", { name: "イベント" }))
    .toHaveAttribute("href", "/events?state=ended&sort=starts_asc");
});
