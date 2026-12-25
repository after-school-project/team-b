import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";
import { createEvents, removeEvents } from "./database";
import { canonicalOrigin, signIn } from "./session";

/**
 * 実セッションでホームへ入れることを確認する。モックせず、本番ビルドの認証・利用状態API・ホームの認可を通す。
 * 準備手順は docs/development/quality-and-poc.md の「ホストでのE2E」を参照する。
 *
 * seed のパスワードはトレース・スクリーンショット・エラーメッセージ・失敗時のページスナップショットに残さない。
 * そのため画面の入力欄には入力せず、ブラウザーと Cookie を共有する要求コンテキストからサインインし、
 * トレースなどの記録をこのファイルでは無効にする。画面での入力と送信は login.spec.ts で確認する。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

async function fetchSignOutAtAuthOrigin(route: Route) {
  return route.fetch({
    headers: {
      ...await route.request().allHeaders(),
      origin: canonicalOrigin ?? new URL(route.request().url()).origin,
    },
  });
}

/**
 * ページがバックフォワードキャッシュから復元されたときのイベントを送る。Playwright の Chromium は BFCache を無効にして起動し、
 * 無効化を外しても保護画面は実際には復元されなかった（2026-11-26 にローカルで確認）ため、復元時の `pageshow` を直接送って分岐を確認する。
 */
async function showFromBackForwardCache(page: Page) {
  // 共通ナビゲーションが操作できる（復元時のリスナーを登録済みの）状態になってから送る。
  const accountMenu = page.getByRole("button", { name: "マイメニュー" });
  await expect(async () => {
    if (await accountMenu.getAttribute("aria-expanded") === "false") await accountMenu.click();
    await expect(accountMenu).toHaveAttribute("aria-expanded", "true", { timeout: 500 });
  }).toPass({ timeout: 10000 });
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
}

test("利用中の利用者は実セッションでホームを表示し、再読み込み後も表示を保つ", async ({ page, baseURL }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/login");

  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { level: 2, name: "最新のQ&A" })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { level: 2, name: "最新のQ&A" })).toBeVisible();
});

test("ログイン画面は有効なセッションを戻り先へ送り、クエリーを保ったままホームを表示する", async ({ page, baseURL }) => {
  await page.goto("/?tab=home");
  await expect(page).toHaveURL("/login?returnTo=%2F%3Ftab%3Dhome");

  await signIn(page, baseURL!, "poc_a001");
  await page.reload();
  await expect(page).toHaveURL("/?tab=home");
  await expect(page.getByRole("heading", { level: 2, name: "最新のQ&A" })).toBeVisible();
});

test("ホームに共通レイアウトを表示し、本人メニューに自分の公開表示名を出す。一般利用者には管理導線を出さない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "ホーム" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "ホーム" }))
    .toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "主要メニュー" })
    .getByRole("link", { name: "お知らせ", exact: true })).toHaveAttribute("href", "/notices");

  const accountButton = page.getByRole("button", { name: "マイメニュー" });
  await accountButton.click();
  await expect(accountButton).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText(/^ログイン中\s*はる$/).filter({ visible: true })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "管理エリア", exact: true })).toHaveCount(0);
});

for (const username of ["poc_s001", "poc_a001", "poc_staff", "poc_school"]) {
  test(`${username} はマイメニューからログアウトし、旧Cookieを使えない`, async ({ page, baseURL }) => {
    await signIn(page, baseURL!, username);
    await page.goto("/");
    await page.getByRole("button", { name: "マイメニュー" }).click();
    const signOut = page.getByRole("button", { name: "ログアウト" });
    await expect(signOut).toBeVisible();
    const sessionCookie = (await page.context().cookies(baseURL))
      .find(({ name }) => name.endsWith("better-auth.session_token"));
    expect(sessionCookie).toBeDefined();

    await page.route("**/api/auth/sign-out", async (route) => {
      await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
    });
    await signOut.click();
    await expect(page).toHaveURL(/\/login$/);

    const oldCookie = `${sessionCookie!.name}=${sessionCookie!.value}`;
    const me = await page.request.get("/api/v1/me", { headers: { Cookie: oldCookie } });
    expect(me.status()).toBe(401);

    await page.setExtraHTTPHeaders({ Cookie: oldCookie });
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { level: 1, name: "ログイン" })).toBeVisible();
  });
}

test("スマートフォンのマイメニューでキーボードからログアウトできる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_a001");
  await page.goto("/");
  // ログアウトは、どの画面幅でもヘッダーのマイメニューの最後に置く（docs/DESIGN.md §7.3）。
  const menuButton = page.getByRole("button", { name: "マイメニュー", exact: true });
  await menuButton.focus();
  await page.keyboard.press("Enter");

  const signOut = page.getByRole("button", { name: "ログアウト" });
  await expect(signOut).toBeVisible();
  await page.route("**/api/auth/sign-out", async (route) => {
    await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
  });
  await signOut.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/login$/);
});

for (const { layout, viewport, menuName, firstLinkName } of [
  {
    layout: "横向き",
    viewport: { width: 844, height: 390 },
    menuName: "マイメニュー",
    firstLinkName: "マイプロフィール",
  },
  {
    layout: "縦向き",
    viewport: { width: 375, height: 812 },
    menuName: "マイメニュー",
    firstLinkName: "マイプロフィール",
  },
]) {
  test(`${layout}のメニューでログアウト失敗後に通常のTab順序を保ち、再試行できる`, async ({ page, baseURL }) => {
    await page.setViewportSize(viewport);
    await signIn(page, baseURL!, "poc_s001");
    await page.goto("/");
    let requests = 0;
    await page.route("**/api/auth/sign-out", async (route) => {
      requests += 1;
      if (requests === 1) {
        await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
        return;
      }
      await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
    });

    const menu = page.getByRole("button", { name: menuName, exact: true });
    const firstLink = page.getByRole("link", { name: firstLinkName, exact: true });
    const signOut = page.getByRole("button", { name: "ログアウト", exact: true });
    await menu.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(firstLink).toBeFocused();
    await signOut.focus();
    await page.keyboard.press("Enter");
    const error = page.getByRole("alert").filter({
      hasText: "ログアウトできませんでした。時間をおいてもう一度お試しください。",
    });
    await expect(error).toBeVisible();
    await expect(signOut).toBeEnabled();
    await expect(signOut).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await page.keyboard.press("Enter");
    // 閉じる前の失敗を、開き直したメニューに残さない。
    await expect(error).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(firstLink).toBeFocused();

    // メニュー内をスクロールして、タップできる位置まで再試行ボタンを表示する。
    await firstLink.hover();
    await page.mouse.wheel(0, 400);
    await expect(signOut).toBeInViewport({ ratio: 1 });
    await signOut.click();
    await expect(page).toHaveURL(/\/login$/);
    expect(requests).toBe(2);
  });
}

test("ログアウト処理中はボタンを無効化し、要求を一度だけ送る", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  await page.getByRole("button", { name: "マイメニュー" }).click();
  let releaseSignOut: () => void = () => {};
  const pending = new Promise<void>((resolve) => { releaseSignOut = resolve; });
  let requests = 0;
  await page.route("**/api/auth/sign-out", async (route) => {
    requests += 1;
    await pending;
    await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
  });

  const signOut = page.getByRole("button", { name: "ログアウト" });
  await signOut.focus();
  await page.keyboard.press("Enter");
  const busyButton = page.getByRole("button", { name: "ログアウト中..." });
  await expect(busyButton).toBeDisabled();
  await expect(busyButton).toBeFocused();
  await expect.poll(() => requests).toBe(1);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  releaseSignOut();
  await expect(page).toHaveURL(/\/login$/);
  expect(requests).toBe(1);
});

test("ログアウト処理中に画面を移動しても、処理中の表示と失敗時のエラーを引き継ぐ", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  let releaseSignOut: () => void = () => {};
  const pending = new Promise<void>((resolve) => { releaseSignOut = resolve; });
  let requests = 0;
  await page.route("**/api/auth/sign-out", async (route) => {
    requests += 1;
    await pending;
    if (requests === 1) {
      await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
      return;
    }
    await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
  });

  const accountMenu = page.getByRole("button", { name: "マイメニュー" });
  await accountMenu.click();
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect.poll(() => requests).toBe(1);
  await page.getByRole("link", { name: "マイプロフィール", exact: true }).click();
  await expect(page).toHaveURL(/\/me\/profile$/);

  await accountMenu.click();
  const busyButton = page.getByRole("button", { name: "ログアウト中..." });
  await expect(busyButton).toBeDisabled();
  await busyButton.focus();
  await page.keyboard.press("Enter");
  releaseSignOut();
  await expect(page.getByRole("alert").filter({
    hasText: "ログアウトできませんでした。時間をおいてもう一度お試しください。",
  })).toBeVisible();
  const signOut = page.getByRole("button", { name: "ログアウト", exact: true });
  await expect(signOut).toBeEnabled();
  expect(requests).toBe(1);

  await signOut.click();
  await expect(page).toHaveURL(/\/login$/);
  expect(requests).toBe(2);
});

test("通信エラーでログアウトできなかった場合もエラーを表示し、再試行できる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  let requests = 0;
  await page.route("**/api/auth/sign-out", async (route) => {
    requests += 1;
    if (requests === 1) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
  });

  await page.getByRole("button", { name: "マイメニュー" }).click();
  const signOut = page.getByRole("button", { name: "ログアウト", exact: true });
  await signOut.click();
  await expect(page.getByRole("alert").filter({
    hasText: "ログアウトできませんでした。時間をおいてもう一度お試しください。",
  })).toBeVisible();
  await expect(signOut).toBeEnabled();

  await signOut.click();
  await expect(page).toHaveURL(/\/login$/);
  expect(requests).toBe(2);
});

test("ログアウト後にブラウザーの戻る操作をしても、保護画面を表示しない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  await page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "Q&A", exact: true }).click();
  await expect(page).toHaveURL(/\/questions$/);
  await page.route("**/api/auth/sign-out", async (route) => {
    await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
  });
  await page.getByRole("button", { name: "マイメニュー" }).click();
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { level: 1, name: "ログイン" })).toBeVisible();
  await expect(page.getByRole("button", { name: "マイメニュー" })).toHaveCount(0);
});

test("移動先の画面が表示される前にログアウトが失敗しても、移動先のメニューにエラーを表示し、再試行できる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  let releaseSignOut: () => void = () => {};
  const signOutGate = new Promise<void>((resolve) => { releaseSignOut = resolve; });
  let releaseProfile: () => void = () => {};
  const profileGate = new Promise<void>((resolve) => { releaseProfile = resolve; });
  let requests = 0;
  await page.route("**/api/auth/sign-out", async (route) => {
    requests += 1;
    if (requests === 1) {
      await signOutGate;
      await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
      return;
    }
    await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
  });
  // 移動先の画面の読み込み（先読みを含む）を止め、ログアウトの失敗を移動先の表示より先に返す。
  await page.route("**/me/profile**", async (route) => {
    await profileGate;
    await route.continue();
  });
  await page.goto("/");

  const accountMenu = page.getByRole("button", { name: "マイメニュー" });
  await accountMenu.click();
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect.poll(() => requests).toBe(1);
  await page.getByRole("link", { name: "マイプロフィール", exact: true }).click();
  const failed = page.waitForResponse((response) => response.url().endsWith("/api/auth/sign-out"));
  releaseSignOut();
  expect((await failed).status()).toBe(503);
  releaseProfile();
  await expect(page).toHaveURL(/\/me\/profile$/);

  await accountMenu.click();
  await expect(page.getByRole("alert").filter({
    hasText: "ログアウトできませんでした。時間をおいてもう一度お試しください。",
  })).toBeVisible();
  const signOut = page.getByRole("button", { name: "ログアウト", exact: true });
  await expect(signOut).toBeEnabled();
  await signOut.click();
  await expect(page).toHaveURL(/\/login$/);
  expect(requests).toBe(2);
});

test("移動先の画面を描画した直後、状態の購読を始める前にログアウトが失敗しても、エラーを表示し再試行できる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  // 1回目のログアウト要求は、移動先の画面が DOM に反映された直後（React の effect より前のマイクロタスク）に 503 で応答する。
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    let intercepted = false;
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (intercepted || new URL(url, location.href).pathname !== "/api/auth/sign-out") return originalFetch(input, init);
      intercepted = true;
      return new Promise<Response>((resolve) => {
        const observer = new MutationObserver(() => {
          if (![...document.querySelectorAll("h1")].some((heading) => heading.textContent === "マイプロフィール")) return;
          observer.disconnect();
          resolve(new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } }));
        });
        observer.observe(document, { childList: true, subtree: true });
      });
    };
  });
  let requests = 0;
  await page.route("**/api/auth/sign-out", async (route) => {
    requests += 1;
    await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
  });
  await page.goto("/");

  const accountMenu = page.getByRole("button", { name: "マイメニュー" });
  await accountMenu.click();
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page.getByRole("button", { name: "ログアウト中..." })).toBeVisible();
  await page.getByRole("link", { name: "マイプロフィール", exact: true }).click();
  await expect(page).toHaveURL(/\/me\/profile$/);
  await expect(page.getByRole("heading", { level: 1, name: "マイプロフィール" })).toBeVisible();

  await accountMenu.click();
  await expect(page.getByRole("alert").filter({
    hasText: "ログアウトできませんでした。時間をおいてもう一度お試しください。",
  })).toBeVisible();
  const signOut = page.getByRole("button", { name: "ログアウト", exact: true });
  await expect(signOut).toBeEnabled();
  expect(requests).toBe(0);
  await signOut.click();
  await expect(page).toHaveURL(/\/login$/);
  expect(requests).toBe(1);
});

test("ログアウトしたページがキャッシュから復元されたら、再読み込みしてログイン画面へ移す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  await page.route("**/api/auth/sign-out", async (route) => {
    await route.fulfill({ response: await fetchSignOutAtAuthOrigin(route) });
  });
  // 復元される前の状態を作るため、ログアウト成功後のログイン画面への移動を取り消し、ログアウトしたページに留める。
  await page.route("**/login", async (route) => {
    if (route.request().isNavigationRequest()) await route.abort("aborted");
    else await route.continue();
  });
  const leaving = page.waitForEvent("requestfailed", (request) => new URL(request.url()).pathname === "/login");

  await page.getByRole("button", { name: "マイメニュー" }).click();
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await leaving;
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "ログアウト中..." })).toBeVisible();

  await page.unroute("**/login");
  await showFromBackForwardCache(page);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { level: 1, name: "ログイン" })).toBeVisible();
});

test("別のページでログアウトした後に保護画面がキャッシュから復元されたら、ログイン画面へ移す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  const response = await page.request.post("/api/auth/sign-out", {
    headers: { Origin: canonicalOrigin ?? new URL(baseURL!).origin },
    data: {},
  });
  expect(response.ok()).toBe(true);

  await showFromBackForwardCache(page);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { level: 1, name: "ログイン" })).toBeVisible();
});

test("ログイン中に保護画面がキャッシュから復元されても、再読み込みせず表示を保つ", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  await page.evaluate(() => { (window as Window & { restoreMarker?: boolean }).restoreMarker = true; });

  const checked = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/me");
  await showFromBackForwardCache(page);
  expect((await checked).status()).toBe(200);
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => (window as Window & { restoreMarker?: boolean }).restoreMarker)).toBe(true);
});

test("学校管理者には実装済みの管理画面への導線を表示する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_school");
  await page.goto("/");
  await expect(page.getByRole("link", { name: "管理エリア", exact: true })).toHaveAttribute("href", "/admin");
});

test("モバイル幅でもキーボードだけでメニューを開閉し、主要導線と管理導線を使える", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_s_mgr");
  await page.goto("/");

  const menuButton = page.getByRole("button", { name: "メニュー", exact: true });
  const homeLink = page.getByRole("link", { name: "ホーム", exact: true });
  await expect(menuButton).toBeVisible();
  await expect(homeLink).toBeHidden();

  await menuButton.focus();
  await page.keyboard.press("Enter");
  await expect(menuButton).toHaveAttribute("aria-expanded", "true");
  await expect(homeLink).toBeVisible();
  // 管理エリアへの導線は、狭い画面ではメニューの末尾に置く。
  await expect(page.getByRole("link", { name: "管理エリア", exact: true })).toBeVisible();

  // 開いたメニュー内のリンクへ Tab で移動でき、Escape で閉じてボタンへ戻る。
  await page.keyboard.press("Tab");
  await expect(homeLink).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menuButton).toHaveAttribute("aria-expanded", "false");
  await expect(menuButton).toBeFocused();
});

test("画面の高さが低いモバイルでも、開いたメニュー内だけをスクロールし、メニューボタンを表示したまま全項目を確認できる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 500 });
  await signIn(page, baseURL!, "poc_school");
  await page.goto("/");

  const closeButton = page.getByRole("button", { name: "メニュー", exact: true });
  await closeButton.click();
  await expect(closeButton).toHaveAttribute("aria-expanded", "true");
  await expect(closeButton).toBeInViewport();
  const header = await page.locator("header").boundingBox();
  expect(header!.height).toBeLessThanOrEqual(500);

  // メニューの最後の項目（管理導線）までメニュー内でスクロールしても、メニューボタンは画面内に残る。
  const adminItem = page.getByRole("link", { name: "管理エリア", exact: true });
  await adminItem.scrollIntoViewIfNeeded();
  await expect(adminItem).toBeInViewport();
  await expect(closeButton).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await closeButton.click();
  await expect(page.getByRole("heading", { level: 1, name: "ホーム" })).toBeInViewport();
});

test("停止中の利用者はホームを表示せず、ログイン画面の停止案内に留まる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_suspended");
  await page.goto("/");
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("button", { name: "ログアウト" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "最新のQ&A" })).toHaveCount(0);
});

test("ホームに4領域（Q&A・お知らせ・通知は5件まで、イベントは4件まで）を表示し、一覧・詳細へ移動できる（GE-01）", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");

  // イベントは広い画面の2列のカードが2段でそろうよう、画面に4件まで表示する（docs/DESIGN.md §9.2）。
  const sections = [
    ["最新のQ&A", "Q&Aをすべて見る", "/questions", 5],
    ["新着のお知らせ", "お知らせをすべて見る", "/notices", 5],
    ["開催予定のイベント", "イベントをすべて見る", "/events", 4],
    ["最新の通知", "通知をすべて見る", "/notifications", 5],
  ] as const;
  for (const [title, moreLabel, href, limit] of sections) {
    const section = page.getByRole("region", { name: title, exact: true });
    await expect(section.getByRole("heading", { level: 2, name: title, exact: true })).toBeVisible();
    await expect(section.getByRole("link", { name: moreLabel })).toHaveAttribute("href", href);
    expect(await section.getByRole("listitem").count()).toBeLessThanOrEqual(limit);
  }
  await expect(page.getByRole("region", { name: "最新の通知", exact: true }).getByText(/^未読\s*\d+件$/)).toBeVisible();

  // 一般利用者には管理エリアへの導線を出さない。
  await expect(page.getByRole("region", { name: "管理", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "管理エリアを開く" })).toHaveCount(0);

  // Q&Aの項目から詳細へ移動できる。
  const question = page.getByRole("region", { name: "最新のQ&A", exact: true }).getByRole("heading", { level: 3 }).first().getByRole("link");
  // 開発用データには公開中の質問があるため、リンクの表示を必須にして導線の欠落を検出する。
  await expect(question).toHaveCount(1);
  const href = await question.getAttribute("href");
  expect(href).toMatch(/^\/questions\/[0-9a-f-]+$/);
  await question.click();
  await expect(page).toHaveURL(href!);

  // 「すべて見る」からキーボードで一覧へ移動できる。
  await page.goto("/");
  const allNotices = page.getByRole("link", { name: "お知らせをすべて見る" });
  await allNotices.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/notices");
});

test("学校管理者のホームには管理エリアへの導線を表示する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_school");
  await page.goto("/");
  await expect(page.getByRole("region", { name: "管理", exact: true }).getByRole("link", { name: "管理エリアを開く" }))
    .toHaveAttribute("href", "/admin");
});

test("モバイル幅でもホームの4領域を横スクロールなしで表示する", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 2, name: "最新の通知", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const viewport of [{ width: 320, height: 568 }, { width: 1280, height: 800 }]) {
  test(`幅${viewport.width}pxでもホームを横スクロールなしで表示する`, async ({ page, baseURL }) => {
    await page.setViewportSize(viewport);
    await signIn(page, baseURL!, "poc_school");
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: /ホーム/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

/** ヒーローの昼・夜と、見出し・説明文の位置。 */
async function heroState(page: Page) {
  return page.evaluate(() => {
    const hero = document.querySelector<HTMLElement>("section[data-lighting]")!;
    const box = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      lighting: hero.dataset.lighting,
      title: box(document.getElementById("home-title")!),
      lead: box(document.getElementById("home-title")!.nextElementSibling!),
    };
  });
}

for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
  for (const { from, before, after } of [
    { from: "17:59:40", before: "day", after: "night" },
    { from: "04:59:40", before: "night", after: "day" },
  ] as const) {
    test(`幅${viewport.width}pxのヒーローは、東京時間の${from}から時刻をまたぐと再読み込みせずに${after === "night" ? "夜" : "昼"}へ切り替わり、文字は動かない（AC-06）`, async ({ page, baseURL }) => {
      await page.setViewportSize(viewport);
      await signIn(page, baseURL!, "poc_s001");
      await page.clock.install({ time: new Date(`2026-12-14T${from}+09:00`) });
      await page.goto("/");
      const hero = page.locator("section[data-lighting]");
      await expect(hero).toHaveAttribute("data-lighting", before);
      await page.evaluate(() => { (window as Window & { heroMarker?: boolean }).heroMarker = true; });
      // 画像は <picture> の候補から選ばれた後に currentSrc が決まる。
      const image = hero.locator("img");
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.currentSrc))
        .toMatch(before === "night" ? /\/images\/hero\/night\// : /\/images\/hero\/(?!night\/)/);
      const initial = await heroState(page);

      // 30秒ごとの確認で、時刻をまたいだことを反映する。
      await page.clock.runFor(30_000);
      await expect(hero).toHaveAttribute("data-lighting", after);
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.currentSrc))
        .toMatch(after === "night" ? /\/images\/hero\/night\// : /\/images\/hero\/(?!night\/)/);
      const switched = await heroState(page);
      expect(switched.title).toEqual(initial.title);
      expect(switched.lead).toEqual(initial.lead);
      expect(await page.evaluate(() => (window as Window & { heroMarker?: boolean }).heroMarker)).toBe(true);

      // ウィンドウにフォーカスが戻ったときも確かめ直す。
      await page.clock.setSystemTime(new Date(`2026-12-14T${from}+09:00`));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(hero).toHaveAttribute("data-lighting", before);
    });
  }
}

test("ヒーローに昼・夜を選ぶ切り替えを置かない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  const hero = page.getByRole("region", { name: /ホーム/ });
  await expect(hero).toBeVisible();
  await expect(hero.getByRole("radio")).toHaveCount(0);
  await expect(hero.getByRole("button")).toHaveCount(0);
});

for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
  test(`幅${viewport.width}pxで「コミュニティを見る」へキーボードで移り、最新のQ&Aへ移動してフォーカスを移す（AC-07）`, async ({ page, baseURL }) => {
    await page.setViewportSize(viewport);
    await signIn(page, baseURL!, "poc_s001");
    await page.goto("/");
    const link = page.getByRole("link", { name: "コミュニティを見る" });
    const box = await link.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);

    // 「本文へ移動」から Tab で進み、ヘッダーの操作の後にヒーローのリンクへ届く（再試行の間隔は、ヘッダーの操作の数だけ押せるよう延ばさない）。
    await expect(async () => {
      await page.keyboard.press("Tab");
      await expect(link).toBeFocused({ timeout: 200 });
    }).toPass({ timeout: 10000, intervals: [100] });
    // 写真の上ではフォーカスの枠を白にする（§9.2・§11）。
    expect(await link.evaluate((element) => getComputedStyle(element).outlineColor)).toBe("rgb(255, 255, 255)");

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#home-questions-section$/);
    const heading = page.getByRole("heading", { level: 2, name: "最新のQ&A", exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    // 移動先の見出しが固定ヘッダーに隠れない。
    const header = await page.getByRole("banner").boundingBox();
    const headingBox = await heading.boundingBox();
    expect(headingBox!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
    // 次の Tab は、移動した領域の中（見出しの次の「すべて見る」）へ進む。
    await page.keyboard.press("Tab");
    await expect(page.getByRole("region", { name: "最新のQ&A", exact: true }).getByRole("link", { name: "Q&Aをすべて見る" }))
      .toBeFocused();
  });
}

test("ヘッダーはページの先頭では透明、ヒーローの途中では半透明の紺、ヒーローを過ぎると白い背景にする", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  const header = page.getByRole("banner");
  const headerColors = () => header.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, color: style.color };
  });
  await expect.poll(headerColors).toEqual({ background: "rgba(0, 0, 0, 0)", color: "rgb(255, 255, 255)" });

  // ヒーローの上端のスクリムが上へ動いた位置でも、白い文字の背面を紺で暗くする（§3.4）。
  await page.evaluate(() => window.scrollTo(0, 160));
  await expect.poll(headerColors).toEqual({ background: "rgba(20, 31, 64, 0.72)", color: "rgb(255, 255, 255)" });

  await page.getByRole("heading", { level: 2, name: "新着のお知らせ", exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(headerColors).toEqual({ background: "rgb(255, 255, 255)", color: expect.not.stringMatching(/^rgb\(255, 255, 255\)$/) });

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(headerColors).toEqual({ background: "rgba(0, 0, 0, 0)", color: "rgb(255, 255, 255)" });
});

test("開催予定のイベントは、画面に4件まで、幅1280pxでは2列2段のカードで表示する", async ({ page, baseURL }) => {
  const marker = `e2e-home-${randomUUID()}`;
  await createEvents(marker, [1, 2, 3, 4, 5, 6].map((index) => ({ title: `ホームのイベント${index}` })));
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, baseURL!, "poc_s001");
    await page.goto("/");
    const cards = page.getByRole("region", { name: "開催予定のイベント", exact: true }).getByRole("listitem");
    await expect(cards).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2, 3].map(async (index) => (await cards.nth(index).boundingBox())!));
    expect(boxes[1].y).toBeCloseTo(boxes[0].y, 0);
    expect(boxes[1].x).toBeGreaterThan(boxes[0].x);
    expect(boxes[2].y).toBeGreaterThan(boxes[0].y);
    expect(boxes[2].x).toBeCloseTo(boxes[0].x, 0);
    expect(boxes[3].y).toBeCloseTo(boxes[2].y, 0);
  } finally {
    await removeEvents(marker);
  }
});

test("ホームの英字の見出しは、next/font の Inter と見出し専用の代替書体を使う", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toBeVisible();

  // 見出しは書体名を直接書いているため（docs/DESIGN.md §5）、next/font が付ける名前とずれたら失敗させる。
  const { titleFamilies, interFamily } = await title.evaluate((element) => {
    const families = (value: string) => value.split(",").map((name) => name.trim().replace(/^["']|["']$/g, ""));
    return {
      titleFamilies: families(getComputedStyle(element).fontFamily),
      interFamily: families(getComputedStyle(document.documentElement).getPropertyValue("--font-inter"))[0],
    };
  });
  expect(interFamily).toBeTruthy();
  expect(titleFamilies.slice(0, 2)).toEqual([interFamily, "Hero Title Fallback"]);

  const loadedFaces = await page.evaluate(
    async (family) => (await document.fonts.load(`700 100px "${family}"`, "AFTER SCHOOL")).length,
    interFamily,
  );
  expect(loadedFaces).toBeGreaterThan(0);
});

test("Inter を読み込めないときも、ホームの英字の見出しは折り返して明るい窓に重ならない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.route("**/*.woff2", (route) => route.abort());
  await page.goto("/");
  const line = page.getByRole("heading", { level: 1 }).getByText("AFTER SCHOOL", { exact: true });
  await expect(line).toBeVisible();

  // 代替書体は端末の Arial（または互換の書体）を使う。どちらもない環境では幅を確かめられない。
  const hasFallback = await page.evaluate(async () => {
    try {
      return (await document.fonts.load('700 100px "Hero Title Fallback"', "AFTER SCHOOL")).length > 0;
    } catch {
      return false;
    }
  });
  test.skip(!hasFallback, "Arial（または互換の書体）がないため、代替書体の幅を確認できません。");

  // 代替書体の幅が広がると2行に折り返し、1行目が校舎の明るい窓に重なる（#184、docs/DESIGN.md §3.4）。
  for (const viewport of [{ width: 465, height: 600 }, { width: 486, height: 600 }, { width: 504, height: 600 }, { width: 842, height: 820 }]) {
    await page.setViewportSize(viewport);
    const lineCount = await line.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
    });
    expect(lineCount, `${viewport.width}×${viewport.height}`).toBe(1);
  }
});

/**
 * 見出しの「AFTER SCHOOL」の背面の画素と白い文字のコントラスト比のうち、最も低い値を返す（docs/DESIGN.md 付録A）。
 * 画素は、アプリの CSP の影響を受けない空のページの canvas で読む。
 * 要素の位置は CSS ピクセル、スクリーンショットは物理ピクセルなので、devicePixelRatio を掛けて合わせる。
 */
async function lowestTitleContrast(page: Page) {
  const title = page.getByRole("heading", { level: 1 });
  const rects = await title.getByText("AFTER SCHOOL", { exact: true }).evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const scale = window.devicePixelRatio;
    return Array.from(range.getClientRects(), ({ left, top, right, bottom }) => ({
      left: Math.floor(left * scale), top: Math.floor(top * scale), right: Math.ceil(right * scale), bottom: Math.ceil(bottom * scale),
    }));
  });
  await title.evaluate((element) => { element.style.color = "transparent"; });
  const screenshot = (await page.screenshot()).toString("base64");
  await title.evaluate((element) => { element.style.color = ""; });

  const reader = await page.context().newPage();
  try {
    return await reader.evaluate(async ({ screenshot, rects }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${screenshot}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const linear = (value: number) => {
        const ratio = value / 255;
        return ratio <= 0.04045 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
      };
      let brightest = 0;
      for (const { left, top, right, bottom } of rects) {
        const { data } = context.getImageData(left, top, right - left, bottom - top);
        for (let i = 0; i < data.length; i += 4) {
          brightest = Math.max(brightest, 0.2126 * linear(data[i]) + 0.7152 * linear(data[i + 1]) + 0.0722 * linear(data[i + 2]));
        }
      }
      return 1.05 / (brightest + 0.05);
    }, { screenshot, rects });
  } finally {
    await reader.close();
  }
}

/** ホームを指定の大きさで開き、ヒーローの画像が表示されるまで待つ。 */
async function openHomeHero(page: Page, lighting: string, viewport: { width: number; height: number }, scrollbar = 0) {
  await page.setViewportSize(viewport);
  await page.goto("/");
  const hero = page.locator(`section[data-lighting="${lighting}"]`);
  await expect(hero).toBeVisible();
  // Playwright はスクロールバーを隠すため、幅を取るスクロールバーは <html> の右の余白で再現する。
  await page.evaluate((width) => { document.documentElement.style.paddingRight = `${width}px`; }, scrollbar);
  await page.evaluate(() => document.fonts.ready);
  // 背景の画像の読み込みと、表示されるまでの動きが終わるのを待つ。
  await expect.poll(() => hero.locator("picture").evaluate((picture) => {
    const image = picture.querySelector("img")!;
    const backdrop = picture.parentElement!;
    return image.complete && image.naturalWidth > 0 && getComputedStyle(backdrop).opacity === "1" && backdrop.getAnimations().length === 0;
  })).toBe(true);
}

for (const { lighting, label, time } of [
  { lighting: "day", label: "昼", time: "2026-12-25T12:00:00+09:00" },
  { lighting: "night", label: "夜", time: "2026-12-25T20:00:00+09:00" },
]) {
  test(`高さの低い縦長の画面でも、${label}のホームの英字の見出しは背景との比が 3:1 以上になる`, async ({ page, baseURL }) => {
    await signIn(page, baseURL!, "poc_s001");
    await page.clock.setFixedTime(new Date(time));
    // 480×600 は見出しが2行に折り返す幅、659×600 は横長の構図に切り替わる直前の幅（#186）。
    for (const { scrollbar, ...viewport } of [
      { width: 480, height: 600, scrollbar: 0 },
      { width: 659, height: 600, scrollbar: 0 },
      { width: 630, height: 600, scrollbar: 15 },
      { width: 650, height: 600, scrollbar: 17 },
    ]) {
      await openHomeHero(page, lighting, viewport, scrollbar);
      expect(await lowestTitleContrast(page), `${viewport.width}×${viewport.height}、スクロールバー ${scrollbar}px`).toBeGreaterThanOrEqual(3);
    }
  });

  test.describe(() => {
    test.use({ deviceScaleFactor: 2 });

    test(`高解像度の画面でスクロールしても、${label}のホームの英字の見出しは背景との比が 3:1 以上になる`, async ({ page, baseURL }) => {
      await signIn(page, baseURL!, "poc_s001");
      await page.clock.setFixedTime(new Date(time));
      // 483×600 で80px前後スクロールすると、校舎の明るい部分が見出しの1行目に重なる（#186）。
      await openHomeHero(page, lighting, { width: 483, height: 600 });
      for (const scrollY of [0, 79, 80, 81, 86]) {
        await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), scrollY);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollY);
        expect(await lowestTitleContrast(page), `${scrollY}px スクロール`).toBeGreaterThanOrEqual(3);
      }
    });
  });
}
