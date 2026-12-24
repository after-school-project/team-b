import { expect, type Browser, type CDPSession, type Page } from "@playwright/test";
import { addPasskeyElsewhere, ageSessions, deletePasskeyElsewhere, preparePasswordUser } from "./database";
import { fillSecret, randomPassword, test } from "./secret";
import { canonicalOrigin, signIn } from "./session";

/**
 * パスキーの登録・ログイン・削除と、パスワードの再設定を、Chromium の仮想の認証器で確認する（#171）。
 * 準備手順は docs/development/quality-and-poc.md の「ホストでのE2E」を参照する。
 *
 * パスキーは、IPアドレスのページでは使えず、オリジンも `BETTER_AUTH_URL` と一致する必要がある。そのため、ページは
 * `https://localhost:3100` として開き、要求はすべて、HTTPで動くアプリへ中継する（TLS 終端の背後での動作に相当）。
 * パスワードを扱うため、トレースなどを無効にする。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

const passwordError = "パスキーでログインできませんでした。IDとパスワードでログインしてください。";
const verified = "パスキーで確認済みのため、現在のパスワードは不要です。";

/**
 * `localhost` のページを開けるようにし、仮想の認証器（画面ロックのある端末に相当）を付ける。
 * サーバーが転送（307）を返すURLは開けない。転送先への要求は、Playwright が中継できないため。
 */
async function openPasskeyPage(browser: Browser, baseURL: string, { width = 1280 } = {}) {
  if (!canonicalOrigin || new URL(canonicalOrigin).hostname !== "localhost") {
    throw new Error("BETTER_AUTH_URL を https://localhost:3100 にして、アプリとE2Eを動かしてください。");
  }
  const context = await browser.newContext({ baseURL: canonicalOrigin, viewport: { width, height: 812 } });
  await context.route(`${canonicalOrigin}/**`, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    try {
      const response = await route.fetch({
        url: baseURL + pathname + search, headers: await route.request().allHeaders(), maxRedirects: 0,
      });
      await route.fulfill({ response });
    } catch {
      // 移動で取り消された要求。
      await route.abort().catch(() => {});
    }
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true,
    },
  });
  return { page, cdp, authenticatorId };
}

const credentials = async (cdp: CDPSession, authenticatorId: string) =>
  (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials;

const passkeySection = (page: Page) => page.getByRole("region", { name: "パスキー" });
const passwordSection = (page: Page) => page.getByRole("region", { name: "パスワードの変更" });
const passkeyLogin = (page: Page) => page.getByRole("button", { name: "パスキーでログイン" });
const rows = (page: Page) => page.getByRole("list", { name: "登録済みのパスキー" }).getByRole("listitem");

async function logIn(page: Page, username: string, password: string) {
  await page.getByLabel("ログインID").fill(username);
  await fillSecret(page.getByLabel(/^パスワード/), password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

async function openSecurity(page: Page, username: string, password: string) {
  await page.goto("/login?returnTo=%2Fme%2Fsecurity");
  await logIn(page, username, password);
  await expect(page).toHaveURL("/me/security");
}

async function register(page: Page, name: string) {
  await page.getByLabel(/^パスキーの名前/).fill(name);
  await page.getByRole("button", { name: "パスキーを登録" }).click();
  await expect(passkeySection(page).getByRole("status")).toContainText(`「${name}」を登録しました。`);
}

async function logOut(page: Page) {
  expect(await page.evaluate(async () => (await fetch("/api/auth/sign-out", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  })).status)).toBe(200);
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

/** ブラウザーの確認画面を閉じたときと同じ結果にする（仮想の認証器には、取り消しの操作がない）。 */
async function cancelCeremony(page: Page, method: "create" | "get") {
  await page.evaluate((name) => {
    navigator.credentials[name] = () => Promise.reject(new DOMException("cancelled", "NotAllowedError"));
  }, method);
}

for (const width of [375, 1280]) {
  test(`キーボードだけで登録・ログイン・再設定・削除ができる（幅${width}px）`, async ({ browser, baseURL }) => {
    const username = `e2e_password_passkey_${width}` as const;
    const [old, chosen] = [randomPassword(), randomPassword()];
    await preparePasswordUser(username, old, false);
    const { page, cdp, authenticatorId } = await openPasskeyPage(browser, baseURL!, { width });
    await openSecurity(page, username, old);
    await expect(passkeySection(page)).toContainText("学校の共用PCには登録しないでください。");
    await expect(passkeySection(page).getByRole("heading", { name: "登録済みのパスキーはありません。" })).toBeVisible();

    // 名前を入力して Enter で登録する。誤りは欄の近くに示す。
    const name = page.getByLabel(/^パスキーの名前/);
    await name.focus();
    await page.keyboard.press("Enter");
    await expect(name).toBeFocused();
    await expect(name).toHaveAccessibleDescription(/パスキーの名前を入力してください。/);
    const longName = "とても長い名前のスマートフォン".repeat(3);
    await page.keyboard.insertText(longName);
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText(longName);
    await expect(name).toHaveValue("");
    await expectNoHorizontalOverflow(page);
    const [credential] = await credentials(cdp, authenticatorId);
    expect({ rpId: credential.rpId, resident: credential.isResidentCredential }).toEqual({ rpId: "localhost", resident: true });

    // ログインIDもパスワードも入力せずにログインし、戻り先へ進む。
    await logOut(page);
    await page.goto("/login?returnTo=%2Fme%2Fsecurity");
    await expectNoHorizontalOverflow(page);
    await page.getByRole("button", { name: "ログイン", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(passkeyLogin(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/me/security");

    // 現在のパスワードなしで、新しいパスワードを決める。
    const password = passwordSection(page);
    await expect(password.getByText(verified)).toBeVisible();
    await expect(password.getByLabel(/^現在のパスワード/)).toHaveCount(0);
    await fillSecret(password.getByLabel(/^新しいパスワード(?!（確認）)/), chosen);
    await fillSecret(password.getByLabel(/^新しいパスワード（確認）/), chosen);
    await page.keyboard.press("Enter");
    await expect(password.getByRole("status")).toContainText("パスワードを変更しました。");

    // 削除は確認してから行い、消えた行の代わりに見出しへフォーカスを移す。
    const remove = page.getByRole("button", { name: `「${longName}」を削除` });
    await remove.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "パスキーを削除しますか？" });
    await expect(dialog).toContainText(longName);
    await expect(dialog).toContainText("端末に残ったパスキーは、端末の設定で削除してください。");
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(remove).toBeFocused();
    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "削除する" }).focus();
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(0);
    await expect(passkeySection(page).getByRole("heading", { level: 2, name: "パスキー" })).toBeFocused();
    await expect(passkeySection(page).getByRole("status")).toContainText("を削除しました。");
    // 操作中のセッションは続く。
    await page.reload();
    await expect(page).toHaveURL("/me/security");

    // 端末に残ったパスキーではログインできず、決めたパスワードではログインできる。
    await logOut(page);
    await page.goto("/login");
    await passkeyLogin(page).click();
    await expect(page.getByText(passwordError)).toBeVisible();
    await expect(passkeyLogin(page)).toBeFocused();
    await logIn(page, username, chosen);
    await expect(page).toHaveURL("/");
    await page.context().close();
  });
}

test("端末側で取り消しても、エラーにせず、続けてパスワードでログインできる", async ({ browser, baseURL }) => {
  const username = "e2e_password_passkey_cancel";
  const password = randomPassword();
  await preparePasswordUser(username, password, false);
  const { page } = await openPasskeyPage(browser, baseURL!);
  await openSecurity(page, username, password);

  const verification: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/passkey/verify-")) verification.push(request.url());
  });
  await cancelCeremony(page, "create");
  await page.getByLabel(/^パスキーの名前/).fill("端末");
  await page.getByRole("button", { name: "パスキーを登録" }).click();
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toBeFocused();
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toBeEnabled();
  await expect(page.getByLabel(/^パスキーの名前/)).toHaveValue("端末");
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);

  await logOut(page);
  await page.goto("/login");
  await cancelCeremony(page, "get");
  const options = page.waitForResponse("**/api/auth/passkey/generate-authenticate-options");
  await passkeyLogin(page).click();
  await options;
  await expect(passkeyLogin(page)).toBeEnabled();
  await expect(passkeyLogin(page)).toBeFocused();
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await logIn(page, username, password);
  await expect(page).toHaveURL("/");
  expect(verification).toEqual([]);
  await page.context().close();
});

test("対応していないブラウザーでは、ログインと登録のボタンを出さず、一覧と削除は使える", async ({ browser, baseURL }) => {
  const username = "e2e_password_passkey_none";
  const password = randomPassword();
  await preparePasswordUser(username, password, false);
  const { page } = await openPasskeyPage(browser, baseURL!);
  await openSecurity(page, username, password);
  await register(page, "ほかの端末");

  await page.addInitScript(() => { Reflect.deleteProperty(window, "PublicKeyCredential"); });
  await page.reload();
  await expect(passkeySection(page).getByText("このブラウザーはパスキーに対応していないため、登録できません。")).toBeVisible();
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toHaveCount(0);
  await page.getByRole("button", { name: "「ほかの端末」を削除" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "削除する" }).click();
  await expect(rows(page)).toHaveCount(0);

  await logOut(page);
  await page.goto("/login");
  // 画面が動き始めた後も、ボタンは出ない。
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.getByText("ログインIDを入力してください")).toBeVisible();
  await expect(passkeyLogin(page)).toHaveCount(0);
  await logIn(page, username, password);
  await expect(page).toHaveURL("/");
  await page.context().close();
});

test("ログインから10分を過ぎると登録できず、ログインし直すと同じ画面へ戻る", async ({ browser, baseURL }) => {
  const username = "e2e_password_passkey_late";
  const password = randomPassword();
  await preparePasswordUser(username, password, false);
  const { page, cdp, authenticatorId } = await openPasskeyPage(browser, baseURL!);
  await openSecurity(page, username, password);
  await register(page, "1台目");
  await logOut(page);
  await page.goto("/login?returnTo=%2Fme%2Fsecurity");
  await passkeyLogin(page).click();
  await expect(passwordSection(page).getByText(verified)).toBeVisible();

  // 画面を開いたまま10分を過ぎたとき：送信で分かり、現在のパスワードの欄に切り替わる。
  await ageSessions(username, "10 minutes");
  const chosen = randomPassword();
  await fillSecret(passwordSection(page).getByLabel(/^新しいパスワード(?!（確認）)/), chosen);
  await fillSecret(passwordSection(page).getByLabel(/^新しいパスワード（確認）/), chosen);
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(passwordSection(page).getByLabel(/^現在のパスワード/)).toBeFocused();
  await expect(passwordSection(page).getByText("現在のパスワードを入力してください。")).toBeVisible();
  await expect(passwordSection(page).getByText("現在のパスワードが分からない場合は、パスキーでログインし直してください。")).toBeVisible();
  await expect(passkeySection(page).getByText("登録するには、もう一度ログインしてください。")).toBeVisible();
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toHaveCount(0);

  // ログアウトに失敗したら移動せず、再試行できる。
  const relogin = passkeySection(page).getByRole("button", { name: "ログアウトしてログインし直す" });
  await page.route("**/api/auth/sign-out", (route) => route.abort(), { times: 1 });
  await relogin.click();
  await expect(passkeySection(page).getByRole("alert")).toHaveText("ログアウトできませんでした。時間をおいてもう一度お試しください。");
  await expect(relogin).toBeFocused();
  await expect(page).toHaveURL("/me/security");
  await relogin.click();
  await expect(page).toHaveURL("/login?returnTo=%2Fme%2Fsecurity");
  await logIn(page, username, password);
  await expect(page).toHaveURL("/me/security");
  // パスワードでログインしたときは、現在のパスワードが必要なまま。
  await expect(passwordSection(page).getByLabel(/^現在のパスワード/)).toBeVisible();

  // 登録の画面を開いたまま10分を過ぎたとき。同じ端末の2件目は、端末が断る。
  await page.getByLabel(/^パスキーの名前/).fill("2台目");
  await page.getByRole("button", { name: "パスキーを登録" }).click();
  await expect(passkeySection(page).getByRole("alert")).toHaveText("この端末のパスキーは、すでに登録されています。");
  await ageSessions(username, "10 minutes");
  await page.getByRole("button", { name: "パスキーを登録" }).click();
  await expect(passkeySection(page).getByRole("alert")).toHaveText("ログインから10分を過ぎたため、登録できませんでした。");
  await expect(relogin).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  expect(await credentials(cdp, authenticatorId)).toHaveLength(1);
  await page.context().close();
});

test("画面を開いたまま10分を過ぎると、入力を残したまま表示を切り替える", async ({ browser, baseURL }) => {
  const username = "e2e_password_passkey_open";
  const password = randomPassword();
  await preparePasswordUser(username, password, false);
  const { page } = await openPasskeyPage(browser, baseURL!);
  await page.clock.install();
  await openSecurity(page, username, password);
  await register(page, "1台目");

  // 登録のフォームは、案内に置き換わる。入力中だったときは、見出しへフォーカスを移す。
  await page.getByLabel(/^パスキーの名前/).fill("2台目");
  await page.clock.fastForward("09:00");
  await expect(page.getByLabel(/^パスキーの名前/)).toBeFocused();
  await page.clock.fastForward("01:00");
  await expect(passkeySection(page).getByText("登録するには、もう一度ログインしてください。")).toBeVisible();
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toHaveCount(0);
  await expect(passkeySection(page).getByRole("heading", { level: 2, name: "パスキー" })).toBeFocused();

  // ログインし直す。端末の時計はサーバーより10分進んでいるが、期限は過ぎていない。
  await logOut(page);
  await page.goto("/login?returnTo=%2Fme%2Fsecurity");
  await passkeyLogin(page).click();
  const section = passwordSection(page);
  await expect(section.getByText(verified)).toBeVisible();
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toBeVisible();

  // タイマーが止まっていても（スリープなど）、タブに戻ったときに切り替わる。入力とフォーカスは残る。
  const newPassword = section.getByLabel(/^新しいパスワード(?!（確認）)/);
  await fillSecret(newPassword, randomPassword());
  await page.clock.setSystemTime(Date.now() + 21 * 60_000);
  await expect(section.getByText(verified)).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(section.getByLabel(/^現在のパスワード/)).toBeVisible();
  await expect(section.getByText(verified)).toHaveCount(0);
  await expect(newPassword).toBeFocused();
  expect(await newPassword.evaluate((input: HTMLInputElement) => input.value.length > 0)).toBe(true);
  await page.context().close();
});

test("ほかの画面から「戻る」で戻っても、最新の一覧を示し、10分の期限を数え直さない", async ({ browser, baseURL }) => {
  const username = "e2e_password_passkey_back";
  const password = randomPassword();
  await preparePasswordUser(username, password, false);
  const { page } = await openPasskeyPage(browser, baseURL!);
  await page.clock.install();
  await openSecurity(page, username, password);
  /** 変更の後の読み直しを待ってから、ホームへ移って戻る。 */
  async function leaveAndReturn(change: () => Promise<void>, whileAway = async () => {}) {
    const reloaded = page.waitForResponse((response) => response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/me/security" && response.request().headers().rsc !== undefined);
    await change();
    await (await reloaded).finished();
    await page.getByRole("link", { name: "ホーム" }).first().click();
    await expect(page).toHaveURL("/");
    await whileAway();
    await page.goBack();
    await expect(page).toHaveURL("/me/security");
  }

  await leaveAndReturn(() => register(page, "端末"));
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toBeVisible();

  await leaveAndReturn(async () => {
    await page.getByRole("button", { name: "「端末」を削除" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "削除する" }).click();
    await expect(rows(page)).toHaveCount(0);
  }, () => page.clock.fastForward("10:00"));
  await expect(passkeySection(page).getByText("登録するには、もう一度ログインしてください。")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toHaveCount(0);
  await page.context().close();
});

test("ほかの端末での登録と削除も、登録・削除の後の一覧に反映する", async ({ browser, baseURL }) => {
  const username = "e2e_password_passkey_multi";
  const password = randomPassword();
  await preparePasswordUser(username, password, false);
  const { page } = await openPasskeyPage(browser, baseURL!);
  await openSecurity(page, username, password);
  const heading = passkeySection(page).getByRole("heading", { level: 2, name: "パスキー" });
  await register(page, "PC");
  await expect(rows(page)).toHaveCount(1);

  // 開いたままの画面で最後の1件を削除しても、ほかの端末で登録したものが残っていることが分かる。
  await addPasskeyElsewhere(username, "スマートフォン");
  await page.getByRole("button", { name: "「PC」を削除" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "削除する" }).click();
  await expect(passkeySection(page).getByRole("status")).toContainText("「PC」を削除しました。");
  await expect(rows(page)).toHaveText([/スマートフォン/]);
  await expect(heading).toBeFocused();

  // ほかの端末で削除したものは消え、合わせて10件になったら、登録のフォームの代わりに理由を示す。
  await deletePasskeyElsewhere(username, "スマートフォン");
  for (let index = 1; index <= 9; index++) await addPasskeyElsewhere(username, `端末${index}`);
  await register(page, "新しいPC");
  await expect(rows(page)).toHaveCount(10);
  await expect(rows(page).filter({ hasText: "スマートフォン" })).toHaveCount(0);
  await expect(rows(page).filter({ hasText: "新しいPC" })).toHaveCount(1);
  await expect(passkeySection(page).getByText("登録できるのは10件までです。")).toBeVisible();
  await expect(page.getByRole("button", { name: "パスキーを登録" })).toHaveCount(0);
  await expect(heading).toBeFocused();
  await page.context().close();
});

test("変更できたか確認できないまま10分を過ぎても、入力を変えずに送り直して確認できる", async ({ browser, baseURL }) => {
  const username = "e2e_password_passkey_lost";
  const [old, chosen] = [randomPassword(), randomPassword()];
  await preparePasswordUser(username, old, false);
  const { page } = await openPasskeyPage(browser, baseURL!);
  await page.clock.install();
  await openSecurity(page, username, old);
  await register(page, "端末");
  await logOut(page);
  await page.goto("/login?returnTo=%2Fme%2Fsecurity");
  await passkeyLogin(page).click();

  // サーバーでは変更できたが、応答が届かない。
  await page.route("**/api/v1/me/password", async (route) => {
    await route.fetch({ url: baseURL + "/api/v1/me/password", headers: await route.request().allHeaders() });
    await route.abort();
  }, { times: 1 });
  const section = passwordSection(page);
  await fillSecret(section.getByLabel(/^新しいパスワード(?!（確認）)/), chosen);
  await fillSecret(section.getByLabel(/^新しいパスワード（確認）/), chosen);
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(section.getByRole("alert")).toContainText("変更できたか確認できませんでした。");

  await ageSessions(username, "10 minutes");
  await page.clock.fastForward("10:00");
  await expect(passkeySection(page).getByText("登録するには、もう一度ログインしてください。")).toBeVisible();
  await expect(section.getByLabel(/^現在のパスワード/)).toHaveCount(0);
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(section.getByRole("status")).toContainText("パスワードを変更しました。");
  await expect(section.getByLabel(/^現在のパスワード/)).toBeVisible();
  await logOut(page);
  await page.goto("/login");
  await logIn(page, username, chosen);
  await expect(page).toHaveURL("/");
  await page.context().close();
});

test("学校管理者が設定用リンクを発行し直すと、登録済みのパスキーでログインできない", async ({ browser, page: admin, baseURL }) => {
  const username = "e2e_password_passkey_reset";
  const password = randomPassword();
  await preparePasswordUser(username, password, false);
  const { page } = await openPasskeyPage(browser, baseURL!);
  await openSecurity(page, username, password);
  await register(page, "端末");

  await signIn(admin, baseURL!, "poc_school");
  await admin.route("**/api/**", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin: canonicalOrigin! } }) });
  });
  await admin.goto(`/admin/users/${username}`);
  await admin.getByRole("button", { name: "設定用リンクを発行し直す" }).click();
  const dialog = admin.getByRole("dialog");
  await expect(dialog).toContainText("今のパスワード・登録済みのパスキー・前に発行したリンクは使えなくなります。");
  await dialog.getByRole("button", { name: "発行し直す" }).click();
  await expect(dialog.getByRole("heading", { name: "設定用リンクを発行し直しました" })).toBeVisible();

  // 前のセッションも失効しているため、ログインの入力が表示される。
  await page.goto("/login");
  await passkeyLogin(page).click();
  await expect(page.getByText(passwordError)).toBeVisible();
  await page.context().close();
});
