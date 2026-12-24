import { expect, type Browser, type Page } from "@playwright/test";
import { preparePasswordUser } from "./database";
import { holdScripts } from "./hydration";
import { expectSecretValue, fillSecret, randomPassword, test } from "./secret";
import { canonicalOrigin } from "./session";

/**
 * パスワードの変更（GE-07）と仮パスワードの変更（AU-01）を実セッションで確認する（#169）。
 * 準備手順は docs/development/quality-and-poc.md の「ホストでのE2E」を参照する。
 * 実行のたびに作るパスワードも記録に残さないため、トレースなどを無効にし、値は secret.ts の処理だけで扱う。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

/** 本番ビルドは正規オリジンからの更新だけを受け付けるため、ブラウザーが送る Origin を置き換える（my-profile.spec.ts と同じ）。 */
async function sendCanonicalOrigin(page: Page, baseURL: string) {
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const headers = { ...await route.request().allHeaders(), origin };
    await route.fulfill({ response: await route.fetch({ headers }) });
  });
}

async function logIn(page: Page, username: string, password: string) {
  await page.getByLabel("ログインID").fill(username);
  await fillSecret(page.getByLabel(/^パスワード/), password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

const current = (page: Page) => page.getByLabel(/^現在のパスワード/);
const next = (page: Page) => page.getByLabel(/^新しいパスワード(?!（確認）)/);
const confirmation = (page: Page) => page.getByLabel(/^新しいパスワード（確認）/);

async function fillChange(page: Page, values: { current: string; next: string; confirmation?: string }) {
  await fillSecret(current(page), values.current);
  await fillSecret(next(page), values.next);
  await fillSecret(confirmation(page), values.confirmation ?? values.next);
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

async function newLoggedInPage(browser: Browser, baseURL: string, username: string, password: string, path: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await sendCanonicalOrigin(page, baseURL);
  await page.goto(`/login?returnTo=${encodeURIComponent(path)}`);
  await logIn(page, username, password);
  await expect(page).toHaveURL(path);
  return page;
}

test("仮パスワードでログインすると変更だけができ、変更後は再ログインせずに元の画面へ進む", async ({ page, baseURL }) => {
  const username = "e2e_password_first";
  const [temporary, chosen] = [randomPassword(), randomPassword()];
  await preparePasswordUser(username, temporary, true);
  await page.setViewportSize({ width: 375, height: 812 });
  await sendCanonicalOrigin(page, baseURL!);
  await page.goto("/login?returnTo=%2Fnotices");
  await logIn(page, username, temporary);

  const heading = page.getByRole("heading", { level: 1, name: "パスワードの変更" });
  await expect(heading).toBeFocused();
  await expect(page.getByText("仮のパスワードでログインしています。続けるには、新しいパスワードを設定してください。")).toBeVisible();
  await expect(page.getByRole("button", { name: "ログアウト" })).toBeVisible();
  await expect(page.getByText("パスワードを忘れた場合")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  // ほかの画面を直接開いても、変更フォームへ戻る。
  await page.goto("/events");
  await expect(page).toHaveURL("/login?returnTo=%2Fevents");
  await expect(heading).toBeVisible();

  await fillChange(page, { current: temporary, next: chosen });
  await confirmation(page).press("Enter");
  await expect(page).toHaveURL("/events");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("仮パスワードの変更中にログアウトすると、ログインの入力に戻る", async ({ page, baseURL }) => {
  const username = "e2e_password_logout";
  const temporary = randomPassword();
  await preparePasswordUser(username, temporary, true);
  await sendCanonicalOrigin(page, baseURL!);
  await page.goto("/login");
  await logIn(page, username, temporary);
  await page.getByRole("button", { name: "ログアウト" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "ログイン" })).toBeVisible();
  await expect(page.getByLabel("ログインID")).toHaveValue("");
  await page.goto("/");
  await expect(page).toHaveURL("/login");
});

test("マイメニューから開いて変更でき、ほかの端末だけがログアウトされる", async ({ browser, baseURL }) => {
  const username = "e2e_password_self";
  const [old, chosen] = [randomPassword(), randomPassword()];
  await preparePasswordUser(username, old, false);
  const other = await newLoggedInPage(browser, baseURL!, username, old, "/notices");
  const page = await newLoggedInPage(browser, baseURL!, username, old, "/");

  await page.getByRole("button", { name: "マイメニュー" }).click();
  await page.getByRole("link", { name: "ログインとセキュリティ" }).filter({ visible: true }).click();
  await expect(page).toHaveURL("/me/security");
  await expect(page.getByRole("heading", { level: 1, name: "ログインとセキュリティ" })).toBeVisible();
  await expect(page.getByRole("region", { name: "ログインID" })).toContainText(username);
  await expect(page.getByText("12〜128文字。ログインIDを含むもの、よく使われるもの、今と同じものは使えません。")).toBeVisible();

  await fillChange(page, { current: old, next: chosen });
  for (const field of [current, next, confirmation]) {
    await field(page).locator("..").getByRole("button", { name: /^表示/ }).click();
    await expect(field(page)).toHaveAttribute("type", "text");
  }
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(page.getByRole("status").filter({ hasText: "パスワードを変更しました。ほかの端末ではログアウトされます。" })).toBeVisible();
  // 次に入力するパスワードが見えないよう、入力の消去とあわせて非表示に戻す。
  for (const field of [current, next, confirmation]) {
    await expectSecretValue(field(page), "");
    await expect(field(page)).toHaveAttribute("type", "password");
  }

  await page.reload();
  await expect(page).toHaveURL("/me/security");
  await other.reload();
  await expect(other).toHaveURL("/login?returnTo=%2Fnotices");
  await logIn(other, username, old);
  await expect(other.getByRole("main").getByRole("alert")).toContainText("ログインできませんでした。");
  await logIn(other, username, chosen);
  await expect(other).toHaveURL("/notices");
  await page.context().close();
  await other.context().close();
});

test("誤りは欄ごとに示して最初の欄へ移り、入力を残す。キーボードだけで操作できる", async ({ page, baseURL }) => {
  const username = "e2e_password_errors";
  const old = randomPassword();
  await preparePasswordUser(username, old, false);
  await page.setViewportSize({ width: 375, height: 812 });
  await sendCanonicalOrigin(page, baseURL!);
  await page.goto("/login?returnTo=%2Fme%2Fsecurity");
  await logIn(page, username, old);
  await expect(page).toHaveURL("/me/security");
  await expectNoHorizontalOverflow(page);

  // 現在 → 表示 → 新しい → 表示 → 確認 → 表示 → 変更する の順に、キーボードで移動できる。
  await current(page).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: /^表示\s*（現在のパスワード）$/ })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(current(page)).toHaveAttribute("type", "text");
  await page.keyboard.press("Tab");
  await expect(next(page)).toBeFocused();
  for (let step = 0; step < 4; step++) await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "変更する" })).toBeFocused();
  await page.keyboard.press("Enter");

  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText("入力内容を確認してください。");
  await expect(current(page)).toBeFocused();
  await expect(current(page)).toHaveAccessibleDescription("現在のパスワードを入力してください。");

  await fillChange(page, { current: old, next: `xx-${username}` });
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(next(page)).toBeFocused();
  await expect(page.getByText("ログインIDを含むパスワードは使えません。")).toBeVisible();

  // ここからはサーバーの判定。
  await fillChange(page, { current: old, next: "password-2026" });
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(page.getByText("よく使われるパスワードのため使えません。別のパスワードを入力してください。")).toBeVisible();
  await expect(next(page)).toBeFocused();

  const chosen = randomPassword();
  await fillChange(page, { current: "wrong-password-value", next: chosen });
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(page.getByText("現在のパスワードが違います。")).toBeVisible();
  await expect(current(page)).toBeFocused();
  await expectSecretValue(next(page), chosen);
  await expectNoHorizontalOverflow(page);
});

test("画面が動き始める前に入力した値を保ち、ログインとパスワードの変更ができる", async ({ page, baseURL }) => {
  const username = "e2e_password_early";
  const [old, chosen] = [randomPassword(), randomPassword()];
  await preparePasswordUser(username, old, false);
  await sendCanonicalOrigin(page, baseURL!);

  const startLogin = await holdScripts(page);
  await page.goto("/login?returnTo=%2Fme%2Fsecurity", { waitUntil: "commit" });
  await page.getByLabel("ログインID").fill(username);
  await fillSecret(page.getByLabel(/^パスワード/), old);
  await startLogin();
  // パスキーの対応を判定して描画し直した後も、値が残る。
  await expect(page.getByRole("button", { name: "パスキーでログイン" })).toBeVisible();
  await expect(page.getByLabel("ログインID")).toHaveValue(username);
  await expectSecretValue(page.getByLabel(/^パスワード/), old);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL("/me/security");

  const startSecurity = await holdScripts(page);
  await page.reload({ waitUntil: "commit" });
  await fillChange(page, { current: old, next: chosen });
  await startSecurity();
  await expect(page.getByLabel(/^パスキーの名前/)).toBeVisible();
  await expectSecretValue(current(page), old);
  await expectSecretValue(next(page), chosen);
  await expectSecretValue(confirmation(page), chosen);
  await confirmation(page).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "パスワードを変更しました。" })).toBeVisible();
});

test("変更できたか確認できないときは入力を残し、同じ再送キーで確認する", async ({ page, baseURL }) => {
  const username = "e2e_password_retry";
  const [old, chosen] = [randomPassword(), randomPassword()];
  await preparePasswordUser(username, old, false);
  await sendCanonicalOrigin(page, baseURL!);
  await page.goto("/login?returnTo=%2Fme%2Fsecurity");
  await logIn(page, username, old);
  await expect(page).toHaveURL("/me/security");

  const keys: string[] = [];
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  await page.route("**/api/v1/me/password", async (route) => {
    const headers: Record<string, string> = { ...await route.request().allHeaders(), origin };
    keys.push(headers["idempotency-key"]);
    const response = await route.fetch({ headers });
    // 1回目は、サーバーでは確定したのに応答を受け取れなかった状態にする。
    if (keys.length === 1) return route.abort();
    await route.fulfill({ response });
  });
  await fillChange(page, { current: old, next: chosen });
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("変更できたか確認できませんでした。");
  await expectSecretValue(next(page), chosen);
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(page.getByRole("status").filter({ hasText: "パスワードを変更しました。" })).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

for (const [status, message] of [
  [429, "試行回数が多いため、しばらく変更できません。約15分後にもう一度お試しください。"],
  [409, "パスワードが別の操作で変更されています。ログイン状態を確認してください。"],
  [401, "ログイン状態を確認できませんでした。再読み込みしてください。"],
] as const) {
  test(`変更が${status}で拒否されたら、入力を残して案内する`, async ({ page }) => {
    await page.route("**/api/v1/me", (route) => route.fulfill({
      status: 200, contentType: "application/json",
      body: '{"data":{"access":"password_change_required","username":"poc_s001","sessionExpiresAt":"2026-12-23T00:00:00.000Z"}}',
    }));
    await page.route("**/api/v1/me/password", (route) => route.fulfill({
      status, headers: status === 429 ? { "Retry-After": "900" } : {}, contentType: "application/json", body: "{}",
    }));
    await page.goto("/login");
    const chosen = randomPassword();
    await fillChange(page, { current: "now-using-this-1", next: chosen });
    await page.getByRole("button", { name: "変更して続ける" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(message);
    await expectSecretValue(next(page), chosen);
    await expect(page.getByRole("button", { name: "ログアウト" })).toBeEnabled();
  });
}
