import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createEventRequests, createEvents, eventRequestsOf, eventRevisionsOf, removeEvents } from "./database";
import { expectErrorAnnouncedOnEnter, expectErrorAtFocus, recordFieldFocus } from "./dialog";
import { holdScripts, waitForForm } from "./hydration";
import { composeText } from "./ime";
import { canonicalOrigin, routeFormSignIn, signIn } from "./session";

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

  // 開催状態・並び順は「絞り込み」の折りたたみの中の選択肢（docs/DESIGN.md §8.2）。条件を指定していないときは閉じている。
  const search = page.getByRole("searchbox", { name: "キーワード" });
  await search.fill("交流会");
  await search.press("Tab");
  const filters = page.locator("summary", { hasText: "絞り込み" });
  await expect(filters).toBeFocused();
  await filters.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("group", { name: "開催状態" }).getByRole("radio", { name: "すべて" })).toBeFocused();
  await page.keyboard.press("Tab");
  const sort = page.getByRole("group", { name: "並び順" });
  await expect(sort.getByRole("radio", { name: "登録日時が新しい順" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(sort.getByRole("radio", { name: "開催日時が近い順" })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "検索する" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/sort=starts_asc/);
  await expect(page.getByRole("heading", { level: 2, name: /^検索結果 \d+件$/ })).toBeFocused();
  await expect(page.getByRole("heading", { name: "学校と卒業生の交流会" })).toBeVisible();
  await expect(page.getByText("在校生の制作もくもく会")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // 条件を指定しているので、折りたたみは開いている。
  await page.getByRole("group", { name: "開催状態" }).getByRole("radio", { name: "開催中止" }).check();
  await page.getByRole("button", { name: "検索する" }).press("Enter");
  await expect(page.getByText("条件に合うイベントはありません。")).toBeVisible();
});

test("広い画面でも検索のボタンの大きさは検索の前後で変わらず、「条件をクリア」の押せる高さは44pxある", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, baseURL!, "poc_s002");
  await page.goto("/events");
  const submit = page.getByRole("button", { name: "検索する" });
  const before = (await submit.boundingBox())!;
  await page.getByRole("searchbox", { name: "キーワード" }).fill("交流会");
  await submit.click();
  const clear = page.getByRole("link", { name: "条件をクリア" });
  await expect(clear).toBeVisible();
  const after = (await submit.boundingBox())!;
  expect([after.x, after.width]).toEqual([before.x, before.width]);
  // 文字の上下（中心から21px）を押しても操作できる。
  const box = (await clear.boundingBox())!;
  for (const offset of [-21, 21]) {
    const hit = await clear.evaluate((element, [x, y]) => document.elementFromPoint(x, y) === element,
      [box.x + box.width / 2, box.y + box.height / 2 + offset]);
    expect(hit).toBe(true);
  }
});

test("未ログインの一覧アクセスは検索条件付きでログインへ戻す", async ({ page }) => {
  await page.goto("/events?state=ended");
  await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("returnTo") === "/events?state=ended");
});

test("共通ナビからイベント一覧を開き直すと未送信の入力と絞り込みをリセットする", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  // 並列実行中に他のテストが作る中止イベントに影響されないよう、シードのイベントに絞る。
  await page.goto("/events?q=" + encodeURIComponent("交流会") + "&state=cancelled");
  const keyword = page.getByRole("searchbox", { name: "キーワード" });
  const state = page.getByRole("group", { name: "開催状態" });
  await expect(keyword).toHaveValue("交流会");
  await expect(state.getByRole("radio", { name: "開催中止" })).toBeChecked();
  await expect(page.getByText("条件に合うイベントはありません。")).toBeVisible();
  await keyword.fill("未送信");
  await state.getByRole("radio", { name: "開催終了" }).check();
  await page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "イベント", exact: true }).click();
  await expect(page).toHaveURL("/events");
  await expect(page.getByRole("heading", { name: "学校と卒業生の交流会" })).toBeVisible();
  await expect(keyword).toHaveValue("");
  // 条件を指定していないので折りたたみは閉じ、開くと既定の「すべて」が選ばれている。
  const filters = page.locator("details", { hasText: "絞り込み" });
  await expect(filters).not.toHaveAttribute("open", "");
  await filters.locator("summary").click();
  await expect(state.getByRole("radio", { name: "すべて" })).toBeChecked();
});

test("キーワードの文字数超過だけを入力欄に案内する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  const keyword = page.getByRole("searchbox", { name: "キーワード" });
  const lengthError = page.getByText("キーワードは100文字以内で入力してください。", { exact: true });
  for (const query of ["limit=0", "state=invalid", "q=" + "a".repeat(100) + "&limit=0"]) {
    await page.goto("/events?" + query);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("検索条件を確認してください。");
    await expect(lengthError).toHaveCount(0);
  }
  const query = new URLSearchParams({ q: "あ".repeat(101) });
  await page.goto("/events?" + query);
  await expect(lengthError).toBeVisible();
  await expect(keyword).toHaveAttribute("aria-invalid", "true");
  await expect(keyword).toHaveAccessibleDescription(/キーワードは100文字以内で入力してください。/);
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
  await page.getByRole("link", { name: "イベント一覧へ" }).press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === "/events"
    && url.searchParams.get("q") === "交流会" && url.searchParams.get("sort") === "starts_asc");
});

test("AC-07 キーワードで検索して結果の見出しへフォーカスを移し、条件を保ったままページを送る", async ({ page, baseURL }) => {
  const marker = `e2e-event-pages-${Date.now()}`;
  await createEvents(marker, Array.from({ length: 21 }, (_, index) => ({ title: `ページ送り ${String(index).padStart(2, "0")}` })));
  try {
    await signIn(page, baseURL!, "poc_s002");
    await page.goto("/events");
    const results = page.getByRole("heading", { level: 2, name: /^(イベント|検索結果) \d+件$/ });
    const keyword = page.getByRole("searchbox", { name: "キーワード" });
    // 送信する値は JavaScript がないときの GET 送信と同じ（絞り込みの選択肢を含む）。
    const firstPage = `/events?q=${marker}&state=all&sort=created_desc`;
    await keyword.fill(marker);
    await keyword.press("Enter");
    await expect(page).toHaveURL(firstPage);
    await expect(results).toHaveText("検索結果 21件");
    await expect(results).toBeFocused();

    const pager = page.getByRole("navigation", { name: "イベント一覧のページ" });
    const rows = page.getByRole("main").getByRole("heading", { level: 3 });
    await expect(rows).toHaveCount(20);
    await expect(pager).toContainText("全21件中 1〜20件目");
    await pager.getByRole("link", { name: /^次へ/ }).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/events\\?q=${marker}&state=all&sort=created_desc&cursor=[^&]+&page=2$`));
    await expect(rows).toHaveCount(1);
    await expect(results).toBeFocused();
    await expect(pager).toContainText("全21件中 21〜21件目");

    // ページ送りを入れる前の URL（cursor だけ）は、何ページ目か分からない位置として、取得した続きを表示する。
    const cursor = new URL(page.url()).searchParams.get("cursor")!;
    await page.goto(`/events?${new URLSearchParams({ q: marker, state: "all", sort: "created_desc", cursor })}`);
    await expect(rows).toHaveCount(1);
    await expect(pager).toContainText("全21件のうち、続きの1件");
    await expect(pager.getByRole("link", { name: "最初のページへ" })).toHaveAttribute("href", firstPage);
    await page.goBack();

    // 詳細の「イベント一覧へ」で、同じ条件・ページへ戻る。
    const listUrl = page.url();
    await rows.first().getByRole("link").click();
    await expect(page.getByRole("heading", { level: 1, name: new RegExp(marker) })).toBeVisible();
    await page.getByRole("link", { name: "イベント一覧へ" }).click();
    await expect(page).toHaveURL(listUrl);
    await pager.getByRole("link", { name: /^前へ/ }).click();
    await expect(page).toHaveURL(firstPage);
    await expect(results).toBeFocused();

    // キーワードが長すぎるときは、結果を出さずにキーワードの欄へフォーカスを移す。
    await keyword.fill("あ".repeat(101));
    await keyword.press("Enter");
    await expect(keyword).toBeFocused();
    await expect(keyword).toHaveAccessibleDescription(/キーワードは100文字以内で入力してください。/);
    await expect(results).toHaveCount(0);
    await page.getByRole("link", { name: "条件をクリア" }).click();
    await expect(page).toHaveURL("/events");
    await expect(results).toBeFocused();
  } finally {
    await removeEvents(marker);
  }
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
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { level: 1, name: "学校と卒業生の交流会" })).toBeVisible();
  await expect(page.getByRole("link", { name: "イベント一覧へ" }))
    .toHaveAttribute("href", "/events?state=ended&sort=starts_asc");
});

/** 画面からの更新要求の Origin を正規オリジンに置き換える（ローカルの HTTP 実行でも本番ビルドの Origin 確認を通す）。 */
async function signInForEventForms(page: Page, baseURL: string, username: string) {
  await signIn(page, baseURL, username);
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route(/\/api\/v1\/(events|me\/event-requests)(\/|$)/, async (route) => {
    if (!["POST", "PATCH"].includes(route.request().method())) return route.continue();
    const headers = { ...await route.request().allHeaders(), origin };
    await route.fulfill({ response: await route.fetch({ headers }) });
  });
}

/** 今日から日数をずらした日本時間の `datetime-local` の値。 */
function jstInput(offsetDays: number, time: string) {
  const date = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  return `${day}T${time}`;
}

test("学校職員（学校管理者を兼任）はモバイル幅・キーボードでイベントを作成して即時公開し、公開後に編集できる", async ({ page, baseURL }) => {
  const marker = `e2e-event-create-${Date.now()}`;
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    // admin-profiles.spec.ts が並行して poc_staff のプロフィールを非表示にするため、状態を変えない学校職員（学校管理者）で作成する。
    await signInForEventForms(page, baseURL!, "poc_school");
    await page.goto("/events");
    await page.getByRole("link", { name: "イベントを作成" }).press("Enter");
    await expect(page).toHaveURL("/events/new");
    await expect(page.getByRole("heading", { level: 1, name: "イベントを作成" })).toBeVisible();

    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 職員の説明会`);
    await page.getByRole("textbox", { name: /概要/ }).fill("学校からの説明会です。");
    await page.getByLabel(/開始日時/).fill(jstInput(7, "10:00"));
    await page.getByLabel(/終了日時/).fill(jstInput(7, "12:00"));
    await expect(page.getByRole("textbox", { name: /参加方法/ })).toHaveCount(0);
    const hybrid = page.getByRole("radio", { name: "ハイブリッド" });
    await hybrid.focus();
    await page.keyboard.press("Space");
    await expect(hybrid).toBeChecked();
    await page.getByRole("textbox", { name: /開催場所/ }).fill("講堂（架空）");
    await page.getByRole("textbox", { name: /参加方法/ }).fill("オンライン会議のURLを前日に案内します。");
    await page.getByRole("textbox", { name: /外部URL/ }).fill("https://example.com/apply");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "公開する" }).press("Enter");

    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    const eventId = new URL(page.url()).pathname.split("/").at(-1)!;
    await expect(page.getByRole("heading", { level: 1, name: `${marker} 職員の説明会` })).toBeVisible();
    await expect(page.getByText("講堂（架空）")).toBeVisible();
    await expect(page.getByText("オンライン会議のURLを前日に案内します。")).toBeVisible();

    await page.goto(`/me/events/${eventId}/edit`);
    const title = page.getByRole("textbox", { name: /タイトル/ });
    await expect(title).toHaveValue(`${marker} 職員の説明会`);
    await expect(page.getByLabel(/開始日時/)).toHaveValue(jstInput(7, "10:00"));
    await title.fill(`${marker} 職員の説明会（更新）`);
    await page.getByRole("radio", { name: "対面" }).check();
    await expect(page.getByRole("textbox", { name: /参加方法/ })).toHaveCount(0);
    await page.getByRole("button", { name: "公開する" }).click();
    await expect(page).toHaveURL(`/events/${eventId}`);
    await expect(page.getByRole("heading", { level: 1, name: `${marker} 職員の説明会（更新）` })).toBeVisible();
    await expect(page.getByText("オンライン会議のURLを前日に案内します。")).toHaveCount(0);
  } finally {
    await removeEvents(marker);
  }
});

test("条件なしの一覧の2ページ目で「条件をクリア」を押すと、未送信のキーワードも消す", async ({ page, baseURL }) => {
  const marker = `e2e-event-clear-${Date.now()}`;
  await createEvents(marker, Array.from({ length: 21 }, (_, index) => ({ title: `クリア ${String(index).padStart(2, "0")}` })));
  try {
    await signIn(page, baseURL!, "poc_s002");
    await page.goto("/events");
    const pager = page.getByRole("navigation", { name: "イベント一覧のページ" });
    await pager.getByRole("link", { name: /^次へ/ }).click();
    await expect(page).toHaveURL(/\/events\?cursor=[^&]+&page=2$/);
    const keyword = page.getByRole("searchbox", { name: "キーワード" });
    await keyword.fill("送信していないキーワード");
    await page.getByRole("link", { name: "条件をクリア" }).click();
    await expect(page).toHaveURL("/events");
    await expect(page.getByRole("heading", { level: 2, name: /^イベント \d+件$/ })).toBeFocused();
    await expect(keyword).toHaveValue("");
  } finally {
    await removeEvents(marker);
  }
});

test("在校生のイベント作成は審査に提出され、一覧に公開されない。入力エラーは項目に案内する", async ({ page, baseURL }) => {
  const marker = `e2e-event-review-${Date.now()}`;
  try {
    await signInForEventForms(page, baseURL!, "poc_s002");
    await page.goto("/events/new");
    await expect(page.getByText("内容は審査に提出され、管理者に承認されると公開されます。")).toBeVisible();
    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 制作発表会`);
    await page.getByRole("textbox", { name: /概要/ }).fill("在校生の制作発表です。");
    await page.getByLabel(/開始日時/).fill(jstInput(3, "18:00"));
    await page.getByRole("radio", { name: "オンライン" }).check();
    await page.getByRole("textbox", { name: /参加方法/ }).fill("配信URLは当日に案内します。");
    const url = page.getByRole("textbox", { name: /外部URL/ });
    // スキームのないURLと開始より前の終了日時は、ブラウザーの検査で止めずに、どちらも欄の下に示す。
    await url.fill("example.com/apply");
    const endsAt = page.getByLabel(/終了日時/);
    await endsAt.fill(jstInput(3, "17:00"));
    await recordFieldFocus(page);
    await page.getByRole("button", { name: "審査に提出する" }).click();

    // 欄へ移したフォーカスで説明が読み上げられるため、案内には重ねて入れない。
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("入力内容を確認してください。");
    await expect(endsAt).toBeFocused();
    await expectErrorAtFocus(page, "終了日時は開始日時より後にしてください。");
    await expect(endsAt).toHaveAttribute("aria-invalid", "true");
    await expect(endsAt).toHaveAccessibleDescription(/終了日時は開始日時より後にしてください。/);
    await expect(url).toHaveAttribute("aria-invalid", "true");
    await expect(url).toHaveAccessibleDescription(/http:\/\/またはhttps:\/\/で始まる/);

    // 1行の入力欄から Enter で送信し、フォーカスが欄に残るときは、具体的なエラーを案内で伝える。
    await endsAt.fill("");
    await expectErrorAnnouncedOnEnter(page, url, "http://またはhttps://で始まる");
    await url.fill("");
    const title = page.getByRole("textbox", { name: /タイトル/ });
    await title.fill("あ".repeat(101));
    await expectErrorAnnouncedOnEnter(page, title, "入力値を確認してください。");
    await title.fill(`${marker} 制作発表会`);
    await page.getByRole("button", { name: "審査に提出する" }).click();

    // 申請は本人一覧（EV-04）内の申請詳細（EV-05）へ移る。
    await expect(page).toHaveURL(/\/me\/events\?event=[0-9a-f-]{36}&request=[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1, name: "新規申請" })).toBeVisible();
    await expect(page.getByText("承認されるまで、このイベントは公開されません。")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: `${marker} 制作発表会` })).toBeVisible();

    await page.goto("/me/events?state=pending");
    await expect(page.getByRole("link", { name: `${marker} 制作発表会` })).toBeVisible();
    await page.goto("/events?q=" + encodeURIComponent(marker));
    await expect(page.getByText("条件に合うイベントはありません。")).toBeVisible();
  } finally {
    await removeEvents(marker);
  }
});

test("編集していない日時の精度と、形式を変えない編集で表示していない参加方法を保持する", async ({ page, baseURL }) => {
  const marker = `e2e-event-keep-${Date.now()}`;
  const [eventId] = await createEvents(marker, [{ title: "精度確認", participationInfo: "当日に配信URLを案内" }]);
  try {
    await signInForEventForms(page, baseURL!, "poc_s001");
    await page.goto(`/me/events/${eventId}/edit`);
    await expect(page.getByRole("radio", { name: "対面" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: /参加方法/ })).toHaveCount(0);
    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 精度確認（更新）`);
    await page.getByRole("button", { name: "審査に提出する" }).click();
    await expect(page).toHaveURL(new RegExp(`/me/events\\?event=${eventId}&request=[0-9a-f-]{36}$`));
    await expect(page.getByRole("heading", { level: 1, name: "編集申請" })).toBeVisible();
    await expect(page.getByText("承認されるまでは、現在の公開内容が表示されます。")).toBeVisible();

    // 入力欄は分単位。分未満（秒・ミリ秒）を持つ日時が、編集しなければそのまま保存されることを確認する。
    const [original, edited] = await eventRevisionsOf(eventId);
    // createEvents は分の境界に開始17.832秒・終了7秒（と500マイクロ秒）を足して作る。
    expect([original.startsAt % 60_000, original.endsAt! % 60_000]).toEqual([17_832, 7_000]);
    expect(edited).toEqual({ ...original, title: `${marker} 精度確認（更新）` });
  } finally {
    await removeEvents(marker);
  }
});

test("画面が動き始める前に入力した値と選んだ開催形式を保ち、続きをキーボードで入力してイベントを作成できる", async ({ page, baseURL }) => {
  const marker = `e2e-event-early-${Date.now()}`;
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await signInForEventForms(page, baseURL!, "poc_school");
    const startScripts = await holdScripts(page);
    await page.goto("/events/new", { waitUntil: "commit" });
    const title = page.getByRole("textbox", { name: /タイトル/ });
    const description = page.getByRole("textbox", { name: /概要/ });
    const venue = page.getByRole("textbox", { name: /開催場所/ });
    const hybrid = page.getByRole("radio", { name: "ハイブリッド" });
    await title.pressSequentially(`${marker} 早い入力`);
    await page.keyboard.press("Tab");
    await expect(description).toBeFocused();
    await page.keyboard.type("1行目");
    await page.keyboard.press("Enter");
    await page.keyboard.type("2行目");
    await page.getByLabel(/開始日時/).fill(jstInput(7, "10:00"));
    await page.getByLabel(/終了日時/).fill(jstInput(7, "12:00"));
    await hybrid.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await expect(venue).toBeFocused();
    await page.keyboard.type("講堂");

    await startScripts();
    // 選んだ形式に合わせて描画し直すと、参加方法の欄が出る。描画し直した後も、値とフォーカスが残る。
    const participation = page.getByRole("textbox", { name: /参加方法/ });
    await expect(participation).toBeVisible();
    await expect(hybrid).toBeChecked();
    await expect(title).toHaveValue(`${marker} 早い入力`);
    await expect(description).toHaveValue("1行目\n2行目");
    await expect(page.getByLabel(/開始日時/)).toHaveValue(jstInput(7, "10:00"));
    await expect(page.getByLabel(/終了日時/)).toHaveValue(jstInput(7, "12:00"));
    await expect(venue).toBeFocused();
    await page.keyboard.type("（架空）");
    await expect(venue).toHaveValue("講堂（架空）");
    await page.keyboard.press("Tab");
    await expect(participation).toBeFocused();
    await page.keyboard.type("前日にURLを案内します。");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByRole("button", { name: "公開する" }).press("Enter");

    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1, name: `${marker} 早い入力` })).toBeVisible();
    await expect(page.getByText(/1行目\s+2行目/)).toBeVisible();
    await expect(page.getByText("講堂（架空）")).toBeVisible();
    await expect(page.getByText("前日にURLを案内します。")).toBeVisible();
  } finally {
    await removeEvents(marker);
  }
});

test("編集画面が動き始める前に書き換えた値とカーソルの位置を保ち、触れていない項目は変えない", async ({ page, baseURL }) => {
  const marker = `e2e-event-early-edit-${Date.now()}`;
  const [eventId] = await createEvents(marker, [{ title: "確認", participationInfo: "当日に配信URLを案内" }]);
  try {
    await signInForEventForms(page, baseURL!, "poc_s001");
    const startScripts = await holdScripts(page);
    await page.goto(`/me/events/${eventId}/edit`, { waitUntil: "commit" });
    const description = page.getByRole("textbox", { name: /概要/ });
    await expect(description).toHaveValue("e2eのイベント本文");
    // 任意の項目を空にした場合も、書き換えとして保つ。
    await page.getByLabel(/終了日時/).fill("");
    await description.focus();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("変更した");

    await startScripts();
    await expect(description).toBeFocused();
    await page.keyboard.type("、");
    await expect(description).toHaveValue("変更した、e2eのイベント本文");
    await expect(page.getByLabel(/終了日時/)).toHaveValue("");
    await expect(page.getByRole("textbox", { name: /タイトル/ })).toHaveValue(`${marker} 確認`);
    await expect(page.getByRole("textbox", { name: /開催場所/ })).toHaveValue("e2eの会場");
    await page.getByRole("button", { name: "審査に提出する" }).press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "編集申請" })).toBeVisible();
    await expect(page.getByText("変更した、e2eのイベント本文")).toBeVisible();

    const [original, edited] = await eventRevisionsOf(eventId);
    expect(edited).toEqual({ ...original, endsAt: null });
  } finally {
    await removeEvents(marker);
  }
});

test("ブラウザーの「戻る」で編集画面に戻ったときは最新の内容を表示し、保存しても古い内容に戻さない", async ({ page, baseURL }) => {
  const marker = `e2e-event-back-${Date.now()}`;
  const [eventId] = await createEvents(marker, [{ title: "確認", author: "poc_school" }]);
  try {
    await signInForEventForms(page, baseURL!, "poc_school");
    const editPath = `/me/events/${eventId}/edit`;
    const description = page.getByRole("textbox", { name: /概要/ });
    const venue = page.getByRole("textbox", { name: /開催場所/ });
    const participation = page.getByRole("textbox", { name: /参加方法/ });
    const hybrid = page.getByRole("group", { name: /開催形式/ }).locator("input[value=hybrid]");
    const save = page.locator("main form button[type=submit]");

    await page.goto(editPath);
    await waitForForm(page);
    // 編集画面を離れている間に、同じイベントを更新する。
    await page.goto(`/events/${eventId}`);
    await page.goto(editPath);
    await waitForForm(page);
    await description.fill("新しい概要");
    await venue.fill("新しい会場");
    await hybrid.check();
    await participation.fill("新しい参加方法");
    await save.click();
    await expect(page).not.toHaveURL(editPath);

    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(editPath);
    await waitForForm(page);
    await expect(description).toHaveValue("新しい概要");
    await expect(hybrid).toBeChecked();
    await expect(venue).toHaveValue("新しい会場");
    await expect(participation).toHaveValue("新しい参加方法");
    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 戻った後`);
    await save.click();
    await expect(page).not.toHaveURL(editPath);

    const [, updated, saved] = await eventRevisionsOf(eventId);
    expect(updated.participationInfo).toBe("新しい参加方法");
    expect(saved).toEqual({ ...updated, title: `${marker} 戻った後` });
    await page.goto(`/events/${eventId}`);
    await expect(page.getByText("新しい概要", { exact: true })).toBeVisible();
    await expect(page.getByText("新しい会場", { exact: true }).first()).toBeVisible();
  } finally {
    await removeEvents(marker);
  }
});

test("日本語の変換中に編集画面が動き始めても、変換を続けられ、入力が重複しない", async ({ page, baseURL }) => {
  const marker = `e2e-event-early-ime-${Date.now()}`;
  const [eventId] = await createEvents(marker, [{ title: "確認" }]);
  try {
    await signInForEventForms(page, baseURL!, "poc_s001");
    for (const [name, original] of [["概要", "e2eのイベント本文"], ["開催場所", "e2eの会場"]] as const) {
      const startScripts = await holdScripts(page);
      await page.goto(`/me/events/${eventId}/edit`, { waitUntil: "commit" });
      const field = page.getByRole("textbox", { name: new RegExp(name) });
      await expect(field).toHaveValue(original);
      await field.focus();
      await page.keyboard.press("Control+Home");
      const commit = await composeText(page, "へん");
      await expect(field).toHaveValue(`へん${original}`);

      await startScripts();
      await commit("変");
      await expect(field).toHaveValue(`変${original}`);
      await page.keyboard.type("更");
      // 別の欄への入力で描画し直した後も残る。
      await page.getByRole("textbox", { name: /外部URL/ }).fill("https://example.com/apply");
      await expect(field).toHaveValue(`変更${original}`);
    }
  } finally {
    await removeEvents(marker);
  }
});

test("強制非表示中のイベントの編集を審査に提出しても、一般の詳細へ誘導しない", async ({ page, baseURL }) => {
  const marker = `e2e-event-hidden-${Date.now()}`;
  const [eventId] = await createEvents(marker, [{ title: "非表示中", hidden: true }]);
  try {
    await signInForEventForms(page, baseURL!, "poc_s001");
    await page.goto(`/me/events/${eventId}/edit`);
    await expect(page.getByText("管理者による非表示は続きます。")).toBeVisible();
    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 非表示中（更新）`);
    await page.getByRole("button", { name: "審査に提出する" }).click();
    await expect(page).toHaveURL(new RegExp(`/me/events\\?event=${eventId}&request=[0-9a-f-]{36}$`));
    // 承認でも強制非表示は解除されないため、公開内容が切り替わるとは案内しない。
    const hiddenNotice = "承認されても、管理者が非表示を解除するまで一般の一覧・詳細には表示されません。";
    await expect(page.getByText(hiddenNotice)).toBeVisible();
    await expect(page.getByText("承認されるまでは、現在の公開内容が表示されます。")).toHaveCount(0);

    // 本人一覧の詳細では非表示を案内し、一般の詳細（404）へのリンクを出さない。
    await page.getByRole("link", { name: "イベントの詳細へ" }).click();
    await expect(page).toHaveURL(`/me/events?event=${eventId}`);
    await expect(page.getByText("管理者により非表示になっています。一般の一覧・詳細には表示されません。")).toBeVisible();
    await expect(page.getByRole("link", { name: "公開ページを見る" })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: `${marker} 非表示中` })).toBeVisible();
    await expect(page.getByText(`編集申請を審査中です。${hiddenNotice}`)).toBeVisible();
    await expect(page.getByRole("heading", { name: "公開版の内容（非表示中）" })).toBeVisible();
    await expect(page.getByRole("link", { name: "編集する" })).toHaveCount(0);
  } finally {
    await removeEvents(marker);
  }
});

test("AC-03 自分のイベントをモバイル幅・キーボードで絞り込み、却下理由を確認できる。取り下げた申請は閲覧専用", async ({ page, baseURL }) => {
  const marker = `e2e-my-events-${Date.now()}`;
  const [published] = await createEvents(marker, [{ title: "公開済み" }]);
  const [rejected, withdrawn] = await createEventRequests(marker, [
    { title: "却下された申請", status: "rejected", reason: "開催場所を具体的に記載してください。" },
    { title: "取り下げた申請", status: "withdrawn", reason: "日程を見直すため" },
  ]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInForEventForms(page, baseURL!, "poc_s001");
    await page.goto("/me/events");
    await expect(page.getByRole("heading", { level: 1, name: "自分のイベント" })).toBeVisible();

    // 状態・並び順は「絞り込み」の折りたたみの中の選択肢。条件を指定していないときは閉じている。
    const filters = page.locator("summary", { hasText: "絞り込み" });
    await filters.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    const state = page.getByRole("group", { name: "状態" });
    await expect(state.getByRole("radio", { name: "すべて" })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(state.getByRole("radio", { name: "却下" })).toBeChecked();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "表示する" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/me\/events\?state=rejected/);
    await expect(page.getByRole("heading", { level: 2, name: /^イベント \d+件$/ })).toBeFocused();
    await expect(page.getByRole("link", { name: `${marker} 却下された申請` })).toBeVisible();
    await expect(page.getByRole("link", { name: `${marker} 公開済み` })).toHaveCount(0);
    await expect(page.getByRole("link", { name: `${marker} 取り下げた申請` })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.getByRole("link", { name: `${marker} 却下された申請` }).press("Enter");
    await expect(page).toHaveURL(`/me/events?state=rejected&sort=created_desc&event=${rejected.eventId}`);
    // 却下済みの申請版は「申請中」と表示しない。
    await expect(page.getByRole("heading", { name: "最新の申請内容（未公開）" })).toBeVisible();
    await expect(page.getByText("申請中の内容（未公開）")).toHaveCount(0);
    await page.getByRole("link", { name: /新規申請.*却下/ }).press("Enter");
    await expect(page).toHaveURL(`/me/events?state=rejected&sort=created_desc&event=${rejected.eventId}&request=${rejected.requestId}`);
    await expect(page.getByText("開催場所を具体的に記載してください。")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // 戻るリンクでイベントの詳細、一覧の条件へ戻れる。
    await page.getByRole("link", { name: "イベントの詳細へ" }).press("Enter");
    await expect(page).toHaveURL(`/me/events?state=rejected&sort=created_desc&event=${rejected.eventId}`);
    await page.getByRole("link", { name: "自分のイベントへ" }).press("Enter");
    await expect(page).toHaveURL("/me/events?state=rejected&sort=created_desc");

    await page.goto(`/me/events?event=${withdrawn.eventId}&request=${withdrawn.requestId}`);
    await expect(page.getByText("取り下げた申請は閲覧のみできます。再開やコピーはできません。")).toBeVisible();
    await expect(page.getByText("日程を見直すため")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);

    // 公開済みのイベントは公開ページと編集への導線を出し、編集画面を経由しても一覧条件を引き継ぐ。
    const position = "state=scheduled&sort=starts_asc";
    await page.goto(`/me/events?${position}&event=${published}`);
    await expect(page.getByRole("link", { name: "公開ページを見る" })).toHaveAttribute("href", `/events/${published}`);
    await page.getByRole("link", { name: "編集する" }).press("Enter");
    await expect(page).toHaveURL(`/me/events/${published}/edit?${position}`);
    await expect(page.getByRole("heading", { level: 1, name: "イベントを編集" })).toBeVisible();
    await expect(page.getByRole("link", { name: "イベントの詳細へ" })).toHaveAttribute("href", `/me/events?${position}&event=${published}`);
    await expect(page.getByRole("link", { name: "キャンセル" })).toHaveAttribute("href", `/me/events?${position}&event=${published}`);
    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 公開済み（更新）`);
    await page.getByRole("button", { name: "審査に提出する" }).click();
    await expect(page).toHaveURL(new RegExp(`/me/events\\?${position}&event=${published}&request=[0-9a-f-]{36}$`));
    await page.getByRole("link", { name: "イベントの詳細へ" }).press("Enter");
    await page.getByRole("link", { name: "自分のイベントへ" }).press("Enter");
    await expect(page).toHaveURL(`/me/events?${position}`);
  } finally {
    await removeEvents(marker);
  }
});

test("AC-03 他人のイベント・申請の本人用URLは404で、内容を表示しない", async ({ page, baseURL }) => {
  const marker = `e2e-my-events-other-${Date.now()}`;
  const [request] = await createEventRequests(marker, [{ title: "他人の申請", status: "rejected", reason: "他人の却下理由" }]);
  try {
    await signIn(page, baseURL!, "poc_s002");
    for (const path of [
      `/me/events?event=${request.eventId}`,
      `/me/events?event=${request.eventId}&request=${request.requestId}`,
      `/me/events/${request.eventId}/edit?request=${request.requestId}`,
    ]) {
      const response = await page.goto(path);
      expect(response?.status()).toBe(404);
      await expect(page.getByText(marker)).toHaveCount(0);
      await expect(page.getByText("他人の却下理由")).toHaveCount(0);
    }
  } finally {
    await removeEvents(marker);
  }
});

test("AC-04 審査中の申請を修正しても受付日時は変わらず、取り下げた申請は再開できない。却下後は修正して再申請できる", async ({ page, baseURL }) => {
  const marker = `e2e-event-request-actions-${Date.now()}`;
  const [pending, rejected] = await createEventRequests(marker, [
    { title: "審査中の申請", status: "pending" },
    { title: "却下された申請", status: "rejected", reason: "開催場所を具体的に記載してください。" },
  ]);
  try {
    await signInForEventForms(page, baseURL!, "poc_s001");
    const [before] = await eventRequestsOf(pending.eventId);

    // 申請中修正：同じ申請の内容を差し替え、初回の受付日時を維持する。
    await page.goto(`/me/events?event=${pending.eventId}&request=${pending.requestId}`);
    await page.getByRole("link", { name: "申請内容を修正する" }).press("Enter");
    await expect(page).toHaveURL(`/me/events/${pending.eventId}/edit?request=${pending.requestId}`);
    await expect(page.getByRole("heading", { level: 1, name: "申請内容を修正" })).toBeVisible();
    await expect(page.getByText("審査中の申請を修正します。最初に申請した日時のまま審査されます。")).toBeVisible();
    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 修正した申請`);
    await page.getByRole("button", { name: "修正を保存する" }).click();
    await expect(page).toHaveURL(`/me/events?event=${pending.eventId}&request=${pending.requestId}`);
    await expect(page.getByRole("heading", { name: `${marker} 修正した申請` })).toBeVisible();
    const modified = await eventRequestsOf(pending.eventId);
    expect(modified).toEqual([{ ...before, title: `${marker} 修正した申請` }]);

    // 取り下げ：確認ダイアログはキーボードで閉じられ、確定後は閲覧のみになる。
    const withdraw = page.getByRole("button", { name: "申請を取り下げる" });
    await withdraw.press("Enter");
    const dialog = page.getByRole("dialog", { name: "申請を取り下げる" });
    await expect(dialog.getByRole("button", { name: "キャンセル" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    // 閉じたときは開いたボタンへ、確定したときは審査状況の見出しへフォーカスを移す（AC-08）。
    await expect(withdraw).toBeFocused();
    await withdraw.press("Enter");
    await dialog.getByRole("button", { name: "取り下げる" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "審査状況" })).toBeFocused();
    await expect(page.getByText("取り下げた申請は閲覧のみできます。再開やコピーはできません。")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "申請内容を修正する" })).toHaveCount(0);
    expect((await eventRequestsOf(pending.eventId)).map(({ status }) => status)).toEqual(["withdrawn"]);
    // 取り下げた申請の修正URLを直接開いても、フォームを出さない。
    await page.goto(`/me/events/${pending.eventId}/edit?request=${pending.requestId}`);
    await expect(page.getByRole("heading", { level: 1, name: "申請を修正できません" })).toBeVisible();
    await expect(page.getByRole("button", { name: "修正を保存する" })).toHaveCount(0);

    // 却下後の再申請：新しい申請を作り、却下した申請は履歴に残す。
    await page.goto(`/me/events?event=${rejected.eventId}&request=${rejected.requestId}`);
    await page.getByRole("link", { name: "修正して再申請する" }).press("Enter");
    await expect(page).toHaveURL(`/me/events/${rejected.eventId}/edit?request=${rejected.requestId}`);
    await expect(page.getByRole("heading", { level: 1, name: "修正して再申請" })).toBeVisible();
    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 再申請`);
    await page.getByRole("button", { name: "再申請する" }).click();
    await expect(page).toHaveURL(new RegExp(`/me/events\\?event=${rejected.eventId}&request=[0-9a-f-]{36}$`));
    expect(page.url()).not.toContain(rejected.requestId);
    await expect(page.getByRole("heading", { name: `${marker} 再申請` })).toBeVisible();
    const resubmitted = await eventRequestsOf(rejected.eventId);
    expect(resubmitted.map(({ id, status }) => [id === rejected.requestId, status])).toEqual([[true, "rejected"], [false, "pending"]]);
    expect(resubmitted[1].submittedAt).toBeGreaterThan(resubmitted[0].submittedAt);
  } finally {
    await removeEvents(marker);
  }
});

test("AC-05 主催者はモバイル幅・キーボードで最終確認してイベントを中止でき、審査中の編集申請は自動で取り下げられる", async ({ page, baseURL }) => {
  const marker = `e2e-event-cancel-${Date.now()}`;
  const [eventId, endedId] = await createEvents(marker, [
    { title: "中止するイベント", pendingEditTitle: "審査中の編集" },
    { title: "終了したイベント", ended: true },
  ]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInForEventForms(page, baseURL!, "poc_s001");
    await page.goto(`/me/events?event=${eventId}`);

    // 確認ダイアログはキャンセルにフォーカスし、Escape で閉じられる。
    const cancel = page.getByRole("button", { name: "開催を中止する" });
    await cancel.press("Enter");
    const dialog = page.getByRole("dialog", { name: "開催を中止する" });
    await expect(dialog.getByRole("button", { name: "キャンセル" })).toBeFocused();
    await expect(dialog.getByText("審査中の編集申請は自動で取り下げられます。")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(cancel).toBeFocused();
    expect((await eventRequestsOf(eventId)).map(({ status }) => status)).toEqual(["pending"]);

    await cancel.press("Enter");
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("textbox", { name: "中止理由（任意）" })).toBeFocused();
    await page.keyboard.type("雨天のため中止します。");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "中止する" })).toBeFocused();
    await page.keyboard.press("Enter");

    // 中止の後はボタンがなくなるため、開催中止の案内の見出しへフォーカスを移す（AC-08）。
    await expect(page.getByRole("heading", { name: "このイベントは開催中止になりました" })).toBeFocused();
    await expect(page.getByText("中止理由：雨天のため中止します。")).toBeVisible();
    await expect(page.getByRole("button", { name: "開催を中止する" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "編集する" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await eventRequestsOf(eventId)).map(({ status }) => status)).toEqual(["withdrawn"]);

    // 自動で取り下げた編集申請は、理由付きで閲覧のみできる。
    await page.getByRole("link", { name: /編集申請/ }).first().click();
    await expect(page.getByText("開催中止に伴い、自動で取り下げました。")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);

    // 一般の詳細にも中止と理由を表示する。
    await page.goto(`/events/${eventId}`);
    await expect(page.getByRole("heading", { name: "このイベントは開催中止になりました" })).toBeVisible();
    await expect(page.getByText("中止理由：雨天のため中止します。")).toBeVisible();

    // 開催終了したイベントは中止・編集できない。
    await page.goto(`/me/events?event=${endedId}`);
    await expect(page.getByText("このイベントは開催終了しました。内容の編集や中止はできません。")).toBeVisible();
    await expect(page.getByRole("button", { name: "開催を中止する" })).toHaveCount(0);
  } finally {
    await removeEvents(marker);
  }
});

test("管理者はモバイル幅・キーボードでイベント申請を審査し、強制非表示・復元できる。却下には理由が必要", async ({ page, baseURL }) => {
  const marker = `e2e-event-moderation-${Date.now()}`;
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  try {
    const [approve, reject] = await createEventRequests(marker, [
      { title: "承認する説明会", status: "pending" }, { title: "却下する説明会", status: "pending" },
    ]);
    await signIn(page, baseURL!, "poc_school");
    await page.route("**/api/v1/admin/**", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
    });
    await page.setViewportSize({ width: 390, height: 844 });

    // 却下は理由がなければ送信せず、入力欄に案内する。
    await page.goto(`/admin/events/${reject.eventId}?request=${reject.requestId}`);
    await recordFieldFocus(page);
    await page.getByRole("button", { name: "却下する" }).press("Enter");
    const reason = page.getByRole("textbox", { name: /却下の理由/ });
    await expect(reason).toBeFocused();
    await expectErrorAtFocus(page, "却下の理由を入力してください。");
    await expect(reason).toHaveAccessibleDescription(/却下の理由を入力してください。/);
    await reason.fill("開催場所を明記してください。");
    await page.getByRole("button", { name: "却下する" }).press("Enter");
    await expect(page.getByText("イベントの申請を却下しました。")).toBeFocused();
    await expect(page.getByText("却下済み", { exact: true })).toBeVisible();

    await page.goto("/admin");
    await page.getByRole("link", { name: /イベントの審査/ }).press("Enter");
    await page.locator("summary", { hasText: "絞り込み" }).press("Enter");
    await page.getByRole("radio", { name: "新規申請" }).check();
    await page.getByRole("button", { name: "適用" }).press("Enter");
    await expect(page.getByRole("heading", { level: 2, name: /^承認待ちの申請 \d+件$/ })).toBeFocused();
    await page.getByRole("link", { name: `${marker} 承認する説明会` }).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/admin/events/${approve.eventId}\\?request=${approve.requestId}$`));
    await expect(page.getByRole("heading", { name: `${marker} 承認する説明会` })).toBeVisible();
    await expect(page.getByText("e2eの申請本文")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.getByRole("button", { name: "承認する" }).press("Enter");
    await expect(page.getByText("イベントの申請を承認しました。")).toBeFocused();
    await page.getByRole("link", { name: "公開管理の詳細へ" }).press("Enter");
    await expect(page.getByText("公開中", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "強制非表示にする" }).press("Enter");
    await expect(page.getByText("イベントを強制非表示にしました。")).toBeFocused();
    await expect(page.getByText("強制非表示", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "公開状態に戻す" }).press("Enter");
    await expect(page.getByText("イベントを公開状態に戻しました。")).toBeFocused();
    await page.getByRole("link", { name: "公開管理一覧へ" }).press("Enter");
    await expect(page).toHaveURL("/admin/events?view=publication");
    await expect(page.getByRole("heading", { level: 2, name: /^イベント \d+件$/ })).toBeVisible();
    await expect(page.getByRole("link", { name: `${marker} 承認する説明会` })).toBeVisible();
  } finally {
    await removeEvents(marker);
  }
});

test("Issue #141 ほかの管理者が先に審査した申請は、競合を案内して最新の内容を読み込める", async ({ browser, page, baseURL }) => {
  const marker = `e2e-event-conflict-${Date.now()}`;
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  // 別の管理者の操作は、別のブラウザーコンテキスト（別のセッション）で行う。
  const other = await browser.newContext({ baseURL });
  try {
    await signIn(await other.newPage(), baseURL!, "poc_s_mgr");
    const [{ eventId, requestId }] = await createEventRequests(marker, [{ title: "競合する説明会", status: "pending" }]);
    await signIn(page, baseURL!, "poc_school");
    await page.route("**/api/v1/admin/**", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
    });
    await page.goto(`/admin/events/${eventId}?request=${requestId}`);
    const approve = page.getByRole("button", { name: "承認する" });
    await expect(approve).toBeVisible();
    const response = await other.request.post(`/api/v1/admin/event-requests/${requestId}/decision`, {
      headers: { Origin: origin, "Idempotency-Key": randomUUID() },
      data: { expectedVersion: 1, decision: "reject", reason: "先に審査しました。" },
    });
    expect(response.status()).toBe(200);

    await approve.click();
    await expect(page.getByRole("alert").filter({ hasText: "内容が更新されています。最新の内容を確認してください。" })).toBeFocused();
    await page.getByRole("button", { name: "最新の内容を読み込む" }).press("Enter");
    await expect(page.getByText("却下済み", { exact: true })).toBeVisible();
    await expect(page.getByText("先に審査しました。")).toBeVisible();
    await expect(approve).toHaveCount(0);
  } finally {
    await other.close();
    await removeEvents(marker);
  }
});

test("Issue #141 編集申請を開いた後にほかの管理者が強制非表示にしても、承認後に今の公開状態を示す", async ({ browser, page, baseURL }) => {
  const marker = `e2e-event-hidden-review-${Date.now()}`;
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  const other = await browser.newContext({ baseURL });
  try {
    await signIn(await other.newPage(), baseURL!, "poc_s_mgr");
    const [eventId] = await createEvents(marker, [{ title: "公開中の説明会", pendingEditTitle: "編集後の説明会" }]);
    const [{ id: requestId }] = await eventRequestsOf(eventId);
    await signIn(page, baseURL!, "poc_school");
    await page.route("**/api/v1/admin/**", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
    });
    await page.goto(`/admin/events/${eventId}?request=${requestId}`);
    await expect(page.getByText("承認しても公開状態は変わりません。強制非表示中の場合は、公開状態に戻すまで公開されません。")).toBeVisible();

    const response = await other.request.post(`/api/v1/admin/events/${eventId}/visibility`, {
      headers: { Origin: origin, "Idempotency-Key": randomUUID() },
      data: { expectedVersion: 1, visibility: "hidden", reason: null },
    });
    expect(response.status()).toBe(200);

    await page.getByRole("button", { name: "承認する" }).click();
    await expect(page.getByText("イベントの申請を承認しました。")).toBeFocused();
    await expect(page.getByRole("region", { name: "審査" })).toContainText("今の公開状態強制非表示");
  } finally {
    await other.close();
    await removeEvents(marker);
  }
});

test("Issue #141 管理者の審査一覧をページ送りし、前のページへ戻れる", async ({ page, baseURL }) => {
  const marker = `e2e-admin-event-pages-${Date.now()}`;
  try {
    await createEventRequests(marker, Array.from({ length: 21 }, (_, index) =>
      ({ title: `ページ送り ${String(index).padStart(2, "0")}`, status: "pending" as const })));
    await signIn(page, baseURL!, "poc_s_mgr");
    await page.goto("/admin/events");
    const results = page.getByRole("heading", { level: 2, name: /^承認待ちの申請 \d+件$/ });
    const pager = page.getByRole("navigation", { name: "申請の一覧のページ" });
    await expect(pager).toContainText(/全\d+件中 1〜20件目/);
    await pager.getByRole("link", { name: /^次へ/ }).press("Enter");
    await expect(page).toHaveURL(/\/admin\/events\?cursor=[^&]+&page=2$/);
    await expect(results).toBeFocused();
    await expect(pager).toContainText(/全\d+件中 21〜/);
    await pager.getByRole("link", { name: /^前へ/ }).press("Enter");
    await expect(page).toHaveURL("/admin/events");
    await expect(results).toBeFocused();
  } finally {
    await removeEvents(marker);
  }
});

test("AC-06 学校職員が管理者により非表示中のイベントを編集すると、審査を経ずに保存して自分のイベントの詳細へ移る", async ({ page, baseURL }) => {
  const marker = `e2e-event-staff-hidden-${Date.now()}`;
  const [eventId] = await createEvents(marker, [{ title: "職員の非表示中", hidden: true, author: "poc_school" }]);
  try {
    await signInForEventForms(page, baseURL!, "poc_school");
    await page.goto(`/me/events/${eventId}/edit`);
    await expect(page.getByText("保存すると公開内容が更新されますが、管理者による非表示は続きます。")).toBeVisible();
    await page.getByRole("textbox", { name: /タイトル/ }).fill(`${marker} 職員の非表示中（更新）`);
    await page.getByRole("button", { name: "編集を保存する" }).click();

    // 一般の詳細（非表示中は404）ではなく、自分のイベントの詳細（EV-04）へ移る。
    await expect(page).toHaveURL(`/me/events?event=${eventId}`);
    await expect(page.getByRole("heading", { level: 1, name: `${marker} 職員の非表示中（更新）` })).toBeVisible();
    await expect(page.getByText("管理者により非表示になっています。一般の一覧・詳細には表示されません。")).toBeVisible();
    expect(await eventRequestsOf(eventId)).toEqual([]);
  } finally {
    await removeEvents(marker);
  }
});

test("AC-07 自分のイベントの一覧をページ送りし、結果の見出しへフォーカスを移して、詳細から同じページへ戻れる", async ({ page, baseURL }) => {
  const marker = `e2e-my-event-pages-${Date.now()}`;
  await createEvents(marker, Array.from({ length: 21 }, (_, index) => ({ title: `ページ送り ${String(index).padStart(2, "0")}` })));
  try {
    await signIn(page, baseURL!, "poc_s001");
    await page.goto("/me/events");
    // 並行するテストも poc_s001 のイベントを作るため、件数は21件以上として確かめる。
    const results = page.getByRole("heading", { level: 2, name: /^イベント \d+件$/ });
    const pager = page.getByRole("navigation", { name: "自分のイベント一覧のページ" });
    await expect(pager).toContainText(/全\d+件中 1〜20件目/);
    await pager.getByRole("link", { name: /^次へ/ }).press("Enter");
    await expect(page).toHaveURL(/\/me\/events\?cursor=[^&]+&page=2$/);
    await expect(results).toBeFocused();
    await expect(pager).toContainText(/全\d+件中 21〜/);

    const listUrl = page.url();
    await page.getByRole("main").getByRole("heading", { level: 3 }).first().getByRole("link").click();
    await expect(page).toHaveURL(/event=[0-9a-f-]{36}$/);
    await page.getByRole("link", { name: "自分のイベントへ" }).click();
    await expect(page).toHaveURL(listUrl);
    await pager.getByRole("link", { name: /^前へ/ }).click();
    await expect(page).toHaveURL("/me/events");
    await expect(results).toBeFocused();
  } finally {
    await removeEvents(marker);
  }
});

test("AC-08 開始日が過ぎた審査中の新規申請は、開催日の修正が必要なことと審査されない理由を案内する", async ({ page, baseURL }) => {
  const marker = `e2e-event-date-${Date.now()}`;
  const [request] = await createEventRequests(marker, [{ title: "開始日が過ぎた申請", status: "pending", pastStart: true }]);
  try {
    await signIn(page, baseURL!, "poc_s001");
    const notice = "開始日が過ぎています。開始日を今日以降に修正するまで、この申請は審査されません。";
    await page.goto(`/me/events?event=${request.eventId}`);
    await expect(page.getByText("開催日の修正が必要").first()).toBeVisible();

    await page.goto(`/me/events?event=${request.eventId}&request=${request.requestId}`);
    await expect(page.getByText(notice)).toBeVisible();
    await page.getByRole("link", { name: "申請内容を修正する" }).click();
    await expect(page.getByRole("alert").filter({ hasText: notice })).toBeVisible();
    const startsAt = page.getByLabel(/開始日時/);
    await expect(startsAt).toHaveAttribute("aria-invalid", "true");
    await expect(startsAt).toHaveAccessibleDescription(/開始日は今日以降の日付にしてください。/);

    // 今日以降の日付を入力すると欄の誤りは外れ、保存するまで画面上部の案内は残す。
    await startsAt.fill(jstInput(3, "18:00"));
    await expect(startsAt).not.toHaveAttribute("aria-invalid", "true");
    await expect(startsAt).not.toHaveAccessibleDescription(/開始日は今日以降の日付にしてください。/);
    await expect(page.getByRole("alert").filter({ hasText: notice })).toBeVisible();
  } finally {
    await removeEvents(marker);
  }
});

/** 今フォーカスしている要素が、固定ヘッダーの下に隠れていないことを確かめる（「本文へ移動」とヘッダーの中の要素は除く）。 */
async function expectFocusBelowHeader(page: Page) {
  const position = await page.evaluate(() => {
    const header = document.querySelector("header")!;
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body || header.contains(active) || active.closest("a[href='#main-content']")) return null;
    return { name: active.textContent?.trim().slice(0, 30), top: active.getBoundingClientRect().top, headerBottom: header.getBoundingClientRect().bottom };
  });
  if (position) expect(position.top, `${position.name} がヘッダーに隠れている`).toBeGreaterThanOrEqual(position.headerBottom - 1);
}

test("AC-03 モバイル幅でキーボードのフォーカスを前後に動かしても、フォーカスした要素が固定ヘッダーに隠れない", async ({ page, baseURL }) => {
  const marker = `e2e-event-focus-${Date.now()}`;
  const [eventId] = await createEvents(marker, [{ title: "フォーカスの確認", externalUrl: "https://example.com/focus" }]);
  try {
    await page.setViewportSize({ width: 390, height: 640 });
    await signIn(page, baseURL!, "poc_s001");
    for (const path of ["/events", `/events/${eventId}`, `/me/events?event=${eventId}`, `/me/events/${eventId}/edit`]) {
      await page.goto(path);
      await page.locator("body").click({ position: { x: 1, y: 1 } });
      // 下へ進めてから戻る。戻るときに上へスクロールするため、ヘッダーに隠れやすい。
      for (let index = 0; index < 25; index += 1) {
        await page.keyboard.press("Tab");
        await expectFocusBelowHeader(page);
      }
      for (let index = 0; index < 25; index += 1) {
        await page.keyboard.press("Shift+Tab");
        await expectFocusBelowHeader(page);
      }
    }
  } finally {
    await removeEvents(marker);
  }
});
