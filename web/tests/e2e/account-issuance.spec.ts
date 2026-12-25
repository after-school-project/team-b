import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { expectErrorAtFocus, openWithEnter, recordFieldFocus } from "./dialog";
import { latestAuditLogIdOf, userIdOf } from "./database";
import { holdScripts, waitForForm } from "./hydration";
import { expectPath, expectSecretValue, fillSecret, openSetupLink, randomPassword, setupPath, test } from "./secret";
import { canonicalOrigin, signIn } from "./session";

/**
 * アカウントの発行（AD-12）・設定用リンクの発行し直し（AD-11）・パスワードの設定（AU-06）を実セッションで確認する（#170）。
 * 発行した利用者は監査ログが参照するため削除しない。実行ごとに違うログインIDを使う。
 * 設定用リンクとパスワードを記録に残さないため、トレースなどを無効にし、値は secret.ts の処理だけで扱う。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

const newId = (label: string) => `e2e_${label}_${randomBytes(4).toString("hex")}`;
const header = "ログインID,表示名,所属,卒業予定,実名,学校の照会情報,学科,入学年度,卒業年度";
const row = (username: string, name: string, more = "学校職員,") => `${username},${name},${more},架空 ${name},DEMO-${username},,,`;

/** 本番ビルドは正規オリジンからの更新だけを受け付けるため、ブラウザーが送る Origin を置き換える（password-change.spec.ts と同じ）。 */
async function sendCanonicalOrigin(page: Page, baseURL: string) {
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });
}

/** 処理は確定させ、最初の応答だけを画面に届けない。 */
async function loseFirstResponse(page: Page, baseURL: string, path: string) {
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route(`**${path}`, async (route) => {
    await route.fetch({ headers: { ...await route.request().allHeaders(), origin } });
    await route.abort();
  }, { times: 1 });
}

async function openIssue(page: Page, baseURL: string) {
  await signIn(page, baseURL, "poc_school");
  await sendCanonicalOrigin(page, baseURL);
  await page.goto("/admin/users/new");
  await expect(page.getByRole("heading", { level: 1, name: "アカウントを発行" })).toBeVisible();
}

async function chooseCsv(page: Page, name: string, rows: string[], fileName = "発行.csv") {
  await page.getByLabel(name, { exact: true }).and(page.locator("input[type=file]"))
    .setInputFiles({ name: fileName, mimeType: "text/csv", buffer: Buffer.from([header, ...rows].join("\r\n")) });
}

async function openBulkTab(page: Page) {
  const tab = page.getByRole("button", { name: "まとめて" });
  await expect(async () => {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page", { timeout: 1000 });
  }).toPass({ timeout: 10000 });
}

async function openBulk(page: Page, rows: string[]) {
  await openBulkTab(page);
  await chooseCsv(page, "発行するCSV", rows);
}

async function confirmBulk(page: Page, count: number) {
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "確認" })).toBeFocused();
  await page.getByRole("checkbox", { name: "学校で利用資格を確認済みです" }).check();
  await page.getByRole("button", { name: `${count}人のアカウントを発行する` }).click();
}

const newPassword = (page: Page) => page.getByLabel(/^新しいパスワード(?!（確認）)/);
const confirmation = (page: Page) => page.getByLabel(/^新しいパスワード（確認）/);
const done = (page: Page) => page.getByRole("heading", { level: 1, name: "パスワードを設定しました" });
const unusable = (page: Page) => page.getByRole("heading", { level: 1, name: "このリンクは使えません" });

async function choosePassword(page: Page, password: string) {
  await fillSecret(newPassword(page), password);
  await fillSecret(confirmation(page), password);
  await confirmation(page).press("Enter");
}

async function newPage(browser: Browser, baseURL: string, path: string) {
  const page = await (await browser.newContext({ baseURL })).newPage();
  await sendCanonicalOrigin(page, baseURL);
  if (path.includes("#")) await openSetupLink(page, baseURL, path);
  else await page.goto(path);
  return page;
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

async function tabTo(page: Page, target: Locator) {
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(target).toBeFocused({ timeout: 50 });
  }).toPass({ timeout: 10000, intervals: [0] });
}

test("1人ずつの発行から、本人のパスワードの設定とログインまで進める（AC-01・16）", async ({ page, baseURL, browser, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_school");
  await sendCanonicalOrigin(page, baseURL!);
  await page.goto("/admin/users");
  await page.getByRole("link", { name: "アカウントを発行" }).click();
  await expect(page).toHaveURL("/admin/users/new");
  const username = newId("one");

  // 空のまま進むと、誤りの数と項目ごとの理由を示す。
  const next = page.getByRole("button", { name: "確認へ進む" });
  const alert = page.getByRole("main").getByRole("alert");
  await expect(async () => {
    await next.press("Enter");
    await expect(alert).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await expect(alert).toHaveText("5か所の入力を確認してください。");
  await expect(alert).toBeFocused();
  await expect(page.getByLabel(/^ログインID/)).toHaveAccessibleDescription(/ログインIDを入力してください。/);
  await expectNoHorizontalOverflow(page);

  await page.getByLabel(/^ログインID/).fill(username);
  await page.getByLabel(/^表示名/).fill("はな");
  // 所属はキーボードで1つだけ選べる。卒業予定は在校生のときだけ使える。
  const graduating = page.getByRole("checkbox", { name: "卒業予定として登録する" });
  await expect(graduating).toBeDisabled();
  await page.getByRole("radio", { name: "在校生" }).focus();
  await page.keyboard.press("Space");
  await expect(graduating).toBeEnabled();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "学校職員" })).toBeChecked();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(1);
  await expect(graduating).toBeDisabled();
  await page.getByLabel(/^実名/).fill("架空 花子");
  await page.getByLabel(/^学校の照会情報/).fill("DEMO-1");
  await page.getByLabel(/^学科/).selectOption("情報技術科");
  await page.getByLabel(/^入学年度/).selectOption({ label: "2025年度" });
  await next.press("Enter");

  await expect(page.getByRole("heading", { level: 2, name: "確認" })).toBeFocused();
  await expect(page.getByText("架空 花子")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const issue = page.getByRole("button", { name: "1人のアカウントを発行する" });
  await recordFieldFocus(page);
  await issue.press("Enter");
  await expectErrorAtFocus(page, "学校で利用資格を確認してから、チェックを入れてください。");

  // 戻っても入力を保つ。
  await page.getByRole("button", { name: "入力へ戻る" }).click();
  await expect(page.getByLabel(/^ログインID/)).toHaveValue(username);
  await next.press("Enter");
  await page.getByRole("checkbox", { name: "学校で利用資格を確認済みです" }).press("Space");
  await issue.press("Enter");

  await expect(page.getByRole("heading", { level: 2, name: "結果" })).toBeFocused();
  await expect(page.getByText("1人のアカウントを発行しました。")).toBeVisible();
  await expect(page.getByText("設定用リンクは、この画面を離れると二度と表示できません。")).toBeVisible();
  await expect(page.getByRole("link", { name: /\/setup#/ })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  // コピーする前は、画面内のリンク・戻る・タブの切り替え・続けて発行するのどれでも確認する。
  const dialog = page.getByRole("dialog");
  const stay = dialog.getByRole("button", { name: "この画面に戻る" });
  for (const leave of [
    () => page.getByRole("link", { name: "利用者一覧へ" }).click(),
    () => page.getByRole("button", { name: "利用者一覧へ" }).click(),
    () => page.getByRole("button", { name: "続けて発行する" }).click(),
    () => page.getByRole("button", { name: "まとめて" }).click(),
    () => page.evaluate(() => window.history.back()),
    () => page.evaluate(() => window.history.back()),
  ]) {
    await leave();
    await expect(dialog.getByRole("heading", { name: "設定用リンクを保存せずに離れますか？" })).toBeVisible();
    await stay.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("1人のアカウントを発行しました。")).toBeVisible();
  }
  let unloadPrompts = 0;
  page.on("dialog", async (prompt) => {
    unloadPrompts++;
    await prompt.dismiss();
  });
  await page.evaluate(() => window.location.reload());
  await expect.poll(() => unloadPrompts).toBe(1);

  await page.getByRole("button", { name: "リンクをコピー" }).press("Enter");
  await expect(page.getByText("リンクをコピーしました。")).toBeVisible();
  const path = setupPath(await page.evaluate(() => navigator.clipboard.readText()));
  await page.getByRole("button", { name: "利用者一覧へ" }).click();
  await expect(page).toHaveURL("/admin/users");
  // 戻っても、設定用リンクは残っていない。
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "アカウントを発行" })).toBeVisible();
  expect((await page.locator("body").innerText()).includes(path.slice(7))).toBe(false);

  const own = await newPage(browser, baseURL!, path);
  await own.setViewportSize({ width: 375, height: 812 });
  await expect(own.getByRole("heading", { level: 1, name: "パスワードの設定" })).toBeFocused();
  await expect(own.getByText(username, { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(own);
  // 条件に合わないパスワードは、理由を示して入力に戻す。
  await newPassword(own).fill(`${username}-2026`);
  await confirmation(own).fill("違う入力の確認です。");
  await recordFieldFocus(own);
  await own.getByRole("button", { name: "パスワードを設定する" }).click();
  await expectErrorAtFocus(own, "ログインID");
  await expect(confirmation(own)).toHaveAccessibleDescription(/新しいパスワードと一致していません。/);
  // 開き直しても、まだ使用済みにはなっていない。
  await own.reload();
  const password = randomPassword();
  await choosePassword(own, password);
  await expect(done(own)).toBeFocused();
  expect(own.url().includes("#")).toBe(false);
  await expectNoHorizontalOverflow(own);
  await own.getByRole("button", { name: "ログイン画面へ" }).press("Enter");
  await expectPath(own, "/login");
  await own.getByLabel("ログインID").fill(username);
  await fillSecret(own.getByLabel(/^パスワード/), password);
  await own.getByRole("button", { name: "ログイン", exact: true }).click();
  await expectPath(own, "/");

  const again = await newPage(browser, baseURL!, path);
  await expect(unusable(again)).toBeFocused();
  await again.getByRole("link", { name: "ログイン画面へ" }).click();
  await expectPath(again, "/login");
});

/** 「1人ずつ」の入力で、学校の照会情報のほかを入力する。 */
async function fillSingle(page: Page, username: string) {
  await page.getByLabel(/^ログインID/).fill(username);
  await page.getByLabel(/^表示名/).fill("はな");
  await page.getByRole("radio", { name: "在校生" }).press("Space");
  await page.getByLabel(/^実名/).fill("架空 花子");
  await page.getByLabel(/^学科/).selectOption("情報技術科");
  await page.getByLabel(/^入学年度/).selectOption({ label: "2025年度" });
  await page.getByLabel(/^卒業年度/).selectOption({ label: "2027年度" });
}

test("画面が動き始める前に入力した内容を保ち、確認へ進める", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_school");
  const startScripts = await holdScripts(page);
  await page.goto("/admin/users/new", { waitUntil: "commit" });
  await fillSingle(page, "e2e_early_input");
  const graduating = page.getByRole("checkbox", { name: "卒業予定として登録する" });
  await expect(graduating).toBeDisabled();
  await startScripts();

  // ほかの欄を操作して描画し直した後も、値が残る。
  await page.getByLabel(/^学校の照会情報/).fill("DEMO-1");
  await expect(page.getByLabel(/^ログインID/)).toHaveValue("e2e_early_input");
  await expect(page.getByLabel(/^表示名/)).toHaveValue("はな");
  await expect(page.getByRole("radio", { name: "在校生" })).toBeChecked();
  await expect(page.getByLabel(/^実名/)).toHaveValue("架空 花子");
  await expect(page.getByLabel(/^学科/)).toHaveValue("情報技術科");
  await expect(page.getByLabel(/^入学年度/)).toHaveValue("2025");
  await expect(page.getByLabel(/^卒業年度/)).toHaveValue("2027");
  // 動き始める前に選んだ所属に合わせて、卒業予定を選べるようになる。
  await graduating.press("Space");
  await expect(graduating).toBeChecked();
  await expectNoHorizontalOverflow(page);

  await page.getByRole("button", { name: "確認へ進む" }).press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "確認" })).toBeFocused();
  for (const text of ["e2e_early_input", "はな", "在校生（卒業予定）", "架空 花子", "情報技術科", "2025年度", "2027年度"]) {
    await expect(page.getByRole("main").getByText(text, { exact: true }).first()).toBeVisible();
  }
});

test("画面が動き始める前は、Enter キーや「確認へ進む」を押しても、入力した個人情報を送らない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_school");
  const startScripts = await holdScripts(page);
  // 送信された場合も同じ画面にとどまるよう、内容のない応答を返す。
  let submitted = 0;
  await page.route("**/admin/users/new", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    submitted++;
    await route.fulfill({ status: 204 });
  });
  await page.goto("/admin/users/new", { waitUntil: "commit" });
  await fillSingle(page, "e2e_early_submit");
  const reference = page.getByLabel(/^学校の照会情報/);
  const next = page.getByRole("button", { name: "確認へ進む" });
  await reference.fill("DEMO-1");
  await reference.press("Enter");
  await next.click({ force: true });
  await startScripts();
  expect(submitted).toBe(0);

  // 動き始めた後は、入力を保ったまま、入力欄の Enter でも進める。
  await expect(next).toBeEnabled();
  await expect(page.getByLabel(/^実名/)).toHaveValue("架空 花子");
  await reference.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "確認" })).toBeFocused();
  expect(submitted).toBe(0);
});

test("ブラウザーの「戻る」で開いたときは、前に入力した人の所属・学科・年度を引き継がない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_school");
  await page.goto("/admin/users/new");
  await waitForForm(page);
  await fillSingle(page, "e2e_back");
  await page.goto("/admin/users");
  await page.goBack();
  await expect(page).toHaveURL("/admin/users/new");
  await waitForForm(page);
  // 描画し直した後の値を確かめる。
  await page.getByLabel(/^ログインID/).fill("e2e_next");
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  for (const name of [/^学科/, /^入学年度/, /^卒業年度/]) await expect(page.getByLabel(name)).toHaveValue("");
});

test("発行が拒否されて入力に戻ったときは、入力と、選択欄の誤りを残す", async ({ page, baseURL }) => {
  await openIssue(page, baseURL!);
  await waitForForm(page);
  await fillSingle(page, "e2e_rejected");
  await page.getByLabel(/^学校の照会情報/).fill("DEMO-1");
  await page.route("**/api/v1/admin/accounts", (route) => route.fulfill({
    status: 422,
    json: { error: { code: "VALIDATION_ERROR", fields: [{ path: "accounts.0.graduationYear", code: "invalid", message: "選べない年度です。" }] } },
  }));
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await page.getByRole("checkbox", { name: "学校で利用資格を確認済みです" }).check();
  await page.getByRole("button", { name: "1人のアカウントを発行する" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("1か所の入力を確認してください。");
  const year = page.getByLabel(/^卒業年度/);
  await expect(year).toHaveValue("2027");
  await expect(year).toHaveAccessibleDescription("選べない年度です。");
});

test("CSVの誤りを直して選び直し、全員分を発行して配布用CSVを保存できる（AC-02・03・16）", async ({ page, baseURL }) => {
  await openIssue(page, baseURL!);
  const [first, second] = [newId("bulk"), newId("bulk")];
  await openBulk(page, [row(first, "はな"), `${second.toUpperCase()},,教員,,架空,DEMO-2,,,`]);
  await expect(page.getByText("Excelで0から始まる番号を入力すると、先頭の0が消えます。")).toBeVisible();
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toBeFocused();
  await expect(alert).toContainText("3か所に誤りがあります。");
  const errors = page.getByRole("table", { name: "CSVの誤り" });
  await expect(errors.getByRole("row")).toHaveCount(4);
  await expect(errors.getByRole("row", { name: /3 表示名 入力してください。/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "確認へ進む" })).toHaveCount(0);

  // 同じ名前のファイルを直して選び直せる。タブを切り替えても残る。
  await chooseCsv(page, "発行するCSV", [row(first, "はな"), row(second, "そら", "在校生,はい").replace(`DEMO-${second}`, `DEMO-${first}`)]);
  await expect(page.getByText("2人分を読み込みました。")).toBeVisible();
  await expect(page.getByText(`学校の照会情報が重複しています（2行目・3行目：DEMO-${first}）。`)).toBeVisible();
  await page.getByRole("button", { name: "1人ずつ" }).click();
  await page.getByRole("button", { name: "まとめて" }).click();
  await expect(page.getByText("2人分を読み込みました。")).toBeVisible();

  await confirmBulk(page, 2);
  await expect(page.getByText("2人のアカウントを発行しました。")).toBeVisible();
  const table = page.getByRole("table", { name: "設定用リンク" });
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(table.getByRole("row", { name: new RegExp(second) })).toContainText("架空 そら");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "配布用CSVを保存" }).press("Enter");
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^設定用リンク_\d{8}-\d{6}\.csv$/);
  const lines = (await readFile(await file.path(), "utf8")).trim().split("\r\n");
  expect(lines.length).toBe(3);
  expect(new RegExp(`^"架空 はな","${first}","https://[^"]+/setup#[A-Za-z0-9_-]{43}","\\d{4}年\\d+月\\d+日 \\d+:\\d{2}"$`).test(lines[1])).toBe(true);
  await expect(page.getByText("本人に伝えるログインIDは、下の一覧で確かめてください。")).toBeVisible();
  await expect(page.getByText("配布用CSVのダウンロードを始めました。")).toBeVisible();
  await page.getByRole("button", { name: "保存を確認した" }).press("Enter");
  await expect(page.getByText("配布用CSVを保存しました。送り終えたら、ファイルを削除してください。")).toBeFocused();

  // 保存を確認した後は、確認を出さずに続けて発行できる。発行済みの人が混ざっていれば、誰も発行しない。
  await page.getByRole("button", { name: "続けて発行する" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const third = newId("bulk");
  await chooseCsv(page, "発行するCSV", [row(third, "うみ"), "", row(first, "はな")]);
  await confirmBulk(page, 2);
  await expect(alert).toBeFocused();
  await expect(alert).toContainText("発行済みのログインIDが1件あるため、誰も発行していません。");
  await expect(errors.getByRole("row", { name: new RegExp(`4 ログインID 「${first}」は発行済みです。`) })).toBeVisible();
  await expect(userIdOf(third)).rejects.toThrow();
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalOverflow(page);
});

test("応答を受け取れなくても、二重に発行せず、設定用リンクを発行し直せる（AC-07）", async ({ page, baseURL }) => {
  await openIssue(page, baseURL!);
  const usernames = [newId("lost"), newId("lost")];
  await openBulk(page, usernames.map((username) => row(username, "はな")));
  await loseFirstResponse(page, baseURL!, "/api/v1/admin/accounts");
  await confirmBulk(page, 2);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("発行できたか確認できませんでした。");
  await page.getByRole("button", { name: "結果を確認する" }).press("Enter");
  await expect(page.getByText("2人のアカウントは発行済みです。設定用リンクは表示できません。")).toBeVisible();

  // 発行し直しの応答も受け取れなかった場合は、新しい一括処理で続ける。
  await loseFirstResponse(page, baseURL!, "/api/v1/admin/accounts/password-resets");
  const dialog = page.getByRole("dialog");
  await openWithEnter(page.getByRole("button", { name: "設定用リンクを発行し直す" }), dialog);
  await expect(dialog.getByRole("heading", { name: "2人の設定用リンクを発行し直しますか？" })).toBeVisible();
  await dialog.getByRole("button", { name: "発行し直す" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("発行し直せたか確認できませんでした。");
  await page.getByRole("button", { name: "結果を確認する" }).press("Enter");
  await expect(page.getByText("2人の設定用リンクは発行し直し済みです。")).toBeVisible();
  await openWithEnter(page.getByRole("button", { name: "設定用リンクを発行し直す" }), dialog);
  await dialog.getByRole("button", { name: "発行し直す" }).click();
  await expect(page.getByText("2人の設定用リンクを発行し直しました。")).toBeVisible();
  await expect(page.getByRole("table", { name: "設定用リンク" }).getByRole("row")).toHaveCount(3);
});

test("画面を閉じた後も、同じCSVと監査ログの一括処理IDから、未設定の人だけを発行し直せる（AC-08）", async ({ page, baseURL, browser, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openIssue(page, baseURL!);
  const [finished, waiting] = [newId("closed"), newId("closed")];
  const rows = [row(finished, "はな"), row(waiting, "そら")];
  await openBulk(page, rows);
  await confirmBulk(page, 2);
  const links = new Map<string, string>();
  for (const username of [finished, waiting]) {
    await page.getByRole("button", { name: `リンクをコピー（${username}）` }).click();
    await expect(page.getByRole("button", { name: `コピー済み（${username}）` })).toBeVisible();
    links.set(username, setupPath(await page.evaluate(() => navigator.clipboard.readText())));
  }
  const own = await newPage(browser, baseURL!, links.get(finished)!);
  await choosePassword(own, randomPassword());
  await expect(done(own)).toBeVisible();

  await page.goto(`/admin/audit-logs?logId=${await latestAuditLogIdOf(await userIdOf(waiting), "account.issued")}`);
  const batchId = (await page.locator("dl > div").filter({ hasText: "一括処理ID" }).last().locator("dd").textContent())
    ?.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/)?.[0];
  expect(batchId).toBeTruthy();

  await page.goto("/admin/users/new");
  await openBulk(page, rows);
  await page.getByRole("button", { name: "前回の結果を受け取れなかった場合" }).press("Enter");
  const reissue = page.getByRole("button", { name: "設定用リンクを発行し直す" });
  await reissue.click();
  await expect(page.getByText("前回と同じCSVを選んでください。")).toBeVisible();
  await chooseCsv(page, "前回と同じCSV", [...rows, row("e2e_no_such_user", "うみ")]);
  await page.getByLabel(/^一括処理ID/).fill(batchId!);
  await reissue.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "発行し直す" }).click();
  await expect(page.getByText("1人の設定用リンクを発行し直しました。2人は変えていません。")).toBeVisible();
  await expect(page.getByRole("table", { name: "設定用リンク" })).toContainText(waiting);
  const skipped = page.getByRole("table", { name: "変えていない人" });
  await expect(skipped.getByRole("row", { name: new RegExp(finished) })).toContainText("本人がパスワードを設定済みです。");
  await expect(skipped.getByRole("row", { name: /e2e_no_such_user/ })).toContainText("このログインIDは発行されていません。");

  // 前のリンクは使えない。開いたままのタブで別のリンクを開いたときも確認し直す。
  await openSetupLink(own, baseURL!, links.get(waiting)!);
  await expect(unusable(own)).toBeVisible();
  await page.getByRole("button", { name: `リンクをコピー（${waiting}）` }).click();
  const renewed = setupPath(await page.evaluate(() => navigator.clipboard.readText()));
  await own.evaluate((hash) => { window.location.hash = hash; }, renewed.slice(6));
  await expect(own.getByRole("heading", { level: 1, name: "パスワードの設定" })).toBeFocused();
  await expect(own.getByText(waiting, { exact: true })).toBeVisible();
});

test("利用者詳細から設定用リンクを発行し直し、コピーせずに閉じるときは確認する", async ({ page, baseURL, browser, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openIssue(page, baseURL!);
  const username = newId("reset");
  await openBulk(page, [row(username, "はな")]);
  await confirmBulk(page, 1);
  await page.getByRole("button", { name: `リンクをコピー（${username}）` }).click();
  await expect(page.getByRole("button", { name: `コピー済み（${username}）` })).toBeVisible();
  const before = setupPath(await page.evaluate(() => navigator.clipboard.readText()));

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/admin/users");
  await expect(page.getByText("公開表示名・ユーザーID・ログインIDから探します。")).toBeVisible();
  await page.getByRole("searchbox", { name: "キーワード" }).fill(username);
  await page.getByRole("searchbox", { name: "キーワード" }).press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "利用者 1件" })).toBeVisible();
  await page.getByRole("link", { name: "はな", exact: true }).click();
  await expect(page.getByRole("region", { name: "利用者の情報" })).toContainText(username);

  const open = page.getByRole("button", { name: "設定用リンクを発行し直す" });
  const dialog = page.getByRole("dialog");
  await openWithEnter(open, dialog);
  await expect(dialog).toContainText(`対象：はな（ログインID：${username}）`);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  // 応答を受け取れなくても、もう一度押して結果を確かめ、新しいリンクを受け取れる。
  await loseFirstResponse(page, baseURL!, "/password-reset");
  await openWithEnter(open, dialog);
  const submit = dialog.getByRole("button", { name: "発行し直す" });
  await submit.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("結果を確認できませんでした。");
  await submit.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("発行し直しは済んでいますが、設定用リンクは表示できません。");
  await submit.press("Enter");
  await expect(dialog.getByRole("heading", { name: "設定用リンクを発行し直しました" })).toBeFocused();
  await expectNoHorizontalOverflow(page);

  // 閉じる・Escape の連打・ブラウザーの「戻る」のどれでも、リンクを失う前に確認する。
  const warning = dialog.getByRole("heading", { name: "設定用リンクをコピーせずに閉じますか？" });
  await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(warning).toBeFocused();
  await dialog.getByRole("button", { name: "リンクの表示に戻る" }).click();
  for (let count = 0; count < 5; count++) await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(warning).toBeFocused();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.history.back());
  await expect(warning).toBeFocused();
  await dialog.getByRole("button", { name: "リンクの表示に戻る" }).click();

  await tabTo(page, dialog.getByRole("button", { name: "リンクをコピー" }));
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("リンクをコピーしました。")).toBeVisible();
  const after = setupPath(await page.evaluate(() => navigator.clipboard.readText()));
  await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("設定用リンクを発行し直しました。")).toBeFocused();
  await expect(open).toBeEnabled();

  await expect(unusable(await newPage(browser, baseURL!, before))).toBeVisible();
  await expect(newPassword(await newPage(browser, baseURL!, after))).toBeVisible();
});

test("設定用リンクの確認・設定の失敗を、使えないリンクと分けて再試行できる", async ({ page, baseURL, browser }) => {
  const issuer = await newPage(browser, baseURL!, "/login");
  await openIssue(issuer, baseURL!);
  await openBulk(issuer, [row(newId("retry"), "はな")]);
  await confirmBulk(issuer, 1);
  const download = issuer.waitForEvent("download");
  await issuer.getByRole("button", { name: "配布用CSVを保存" }).click();
  const path = setupPath((await readFile(await (await download).path(), "utf8")).match(/https:[^"]+/)![0]);

  // 別のアカウントでログイン中でも、リンクの対象者のパスワードを設定する。
  await signIn(page, baseURL!, "poc_s002");
  await sendCanonicalOrigin(page, baseURL!);
  await page.route("**/api/v1/password-setup/check", (route) => route.abort(), { times: 1 });
  await openSetupLink(page, baseURL!, path);
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText("リンクを確認できませんでした。");
  await page.getByRole("button", { name: "もう一度確認する" }).press("Enter");
  await expect(newPassword(page)).toBeVisible();

  await loseFirstResponse(page, baseURL!, "/api/v1/password-setup");
  await choosePassword(page, randomPassword());
  await expect(alert).toContainText("設定できたか確認できませんでした。");
  await page.getByRole("button", { name: "パスワードを設定する" }).click();
  await expect(done(page)).toBeFocused();

  // ログアウトできなければ移動しない。
  await page.route("**/api/auth/sign-out", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "ログイン画面へ" }).click();
  await expect(alert).toContainText("ログアウトできませんでした。");
  await page.getByRole("button", { name: "ログイン画面へ" }).click();
  await expectPath(page, "/login");
  await page.goto("/setup");
  await expect(unusable(page)).toBeVisible();
});

test("配布用CSVを保存できなかったときは、保存を確認するまで、離れる前の確認を続ける", async ({ browser, baseURL }) => {
  // ブラウザーがダウンロードを拒否した状態にする。画面からは、保存できたかどうかが分からない。
  const page = await (await browser.newContext({ baseURL, acceptDownloads: false })).newPage();
  await openIssue(page, baseURL!);
  await openBulk(page, [row(newId("deny"), "はな"), row(newId("deny"), "そら")]);
  await confirmBulk(page, 2);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "配布用CSVを保存" }).click();
  expect(await (await download).failure()).not.toBeNull();

  const dialog = page.getByRole("dialog");
  for (const leave of [
    () => page.getByRole("button", { name: "続けて発行する" }).click(),
    () => page.getByRole("link", { name: "利用者一覧へ" }).click(),
  ]) {
    await leave();
    await expect(dialog).toContainText("配布用CSVを保存できたか、まだ確認していません。");
    await dialog.getByRole("button", { name: "この画面に戻る" }).click();
  }
  await expect(page.getByText("配布用CSVを保存しました。", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "設定用リンク" }).getByRole("row")).toHaveCount(3);
});

test("CSVを選び直している間は、前に選んだCSVで確認へ進むことも、発行し直すこともできない", async ({ page, baseURL }) => {
  await openIssue(page, baseURL!);
  const [before, after] = [newId("before"), newId("after")];
  await openBulk(page, [row(before, "はな")]);
  const next = page.getByRole("button", { name: "確認へ進む" });
  await expect(next).toBeVisible();
  await page.getByRole("button", { name: "前回の結果を受け取れなかった場合" }).press("Enter");
  await chooseCsv(page, "前回と同じCSV", [row(before, "はな")], "前回.csv");
  await expect(page.getByText("前回.csv（1人分）")).toBeVisible();
  await page.getByLabel(/^一括処理ID/).fill("00000000-0000-4000-8000-000000000000");

  // 選び直したファイルの読み込みを、合図するまで止める。
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    const released = new Promise<void>((resolve) => { Object.assign(window, { releaseFiles: resolve }); });
    File.prototype.arrayBuffer = async function (this: File) {
      await released;
      return read.call(this);
    };
  });
  await chooseCsv(page, "発行するCSV", [row(after, "そら"), row(newId("after"), "うみ")], "直した発行.csv");
  await chooseCsv(page, "前回と同じCSV", [row(after, "そら"), row(newId("after"), "うみ")], "直した前回.csv");
  await expect(next).toHaveCount(0);
  await expect(page.getByText("直した前回.csv（読み込んでいます…）")).toBeVisible();
  const reissue = page.getByRole("button", { name: "設定用リンクを発行し直す" });
  await expect(reissue).toHaveAttribute("aria-disabled", "true");
  await reissue.press("Enter");
  await page.getByLabel(/^一括処理ID/).press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeHidden();

  await page.evaluate(() => (window as unknown as { releaseFiles: () => void }).releaseFiles());
  await expect(page.getByText("2人分を読み込みました。")).toBeVisible();
  await expect(page.getByText("直した前回.csv（2人分）")).toBeVisible();
  await openWithEnter(reissue, dialog);
  await expect(dialog.getByRole("heading", { name: "2人の設定用リンクを発行し直しますか？" })).toBeVisible();
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await next.click();
  await expect(page.getByRole("table").getByRole("row", { name: new RegExp(after) })).toBeVisible();
  await expect(page.getByText(before)).toHaveCount(0);
});

test("タブを切り替えて別のCSVを選んだ後に、前のCSVの読み込みが終わっても使わない", async ({ page, baseURL }) => {
  await openIssue(page, baseURL!);
  const [before, after] = [newId("before"), newId("after")];
  // 「遅い.csv」の読み込みだけを、合図するまで止める。
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    let release = () => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    const finished = new Promise<void>((resolve) => {
      File.prototype.arrayBuffer = async function (this: File) {
        if (this.name !== "遅い.csv") return read.call(this);
        await released;
        const content = await read.call(this);
        // 読み込んだ後の処理が終わってから知らせる。
        setTimeout(resolve, 200);
        return content;
      };
    });
    Object.assign(window, { finishSlowFile: () => { release(); return finished; } });
  });
  await openBulkTab(page);
  await chooseCsv(page, "発行するCSV", [row(before, "はな")], "遅い.csv");
  await expect(page.getByText("読み込んでいます…")).toBeVisible();
  await page.getByRole("button", { name: "1人ずつ" }).click();
  await openBulkTab(page);
  await chooseCsv(page, "発行するCSV", [row(after, "そら"), row(newId("after"), "うみ")], "新しい.csv");
  await expect(page.getByText("2人分を読み込みました。")).toBeVisible();

  await page.evaluate(() => (window as unknown as { finishSlowFile: () => Promise<void> }).finishSlowFile());
  await expect(page.getByText("新しい.csv")).toBeVisible();
  await expect(page.getByText("遅い.csv")).toHaveCount(0);
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page.getByRole("table").getByRole("row", { name: new RegExp(after) })).toBeVisible();
  await expect(page.getByText(before)).toHaveCount(0);
});

test.describe("同じタブで別の設定用リンクを開く", () => {
  const tokenA = "A".repeat(43);
  const tokenB = "B".repeat(43);
  const input = (page: Page) => page.getByRole("heading", { level: 1, name: "パスワードの設定" });
  const openLink = (page: Page, hash: string) => page.evaluate((value) => { window.location.hash = value; }, hash);

  /** リンクごとの応答を差し替える。設定の要求は記録し、`release` するまで応答を止める。 */
  async function openFirstLink(page: Page) {
    const submitted: string[] = [];
    let release = () => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/v1/password-setup/check", (route) => {
      const username = route.request().postDataJSON().token === tokenA ? "e2e_link_a" : "e2e_link_b";
      return route.fulfill({ json: { data: { username }, meta: {} } });
    });
    await page.route("**/api/v1/password-setup", async (route) => {
      submitted.push(route.request().postDataJSON().token);
      await released;
      await route.fulfill({ json: { data: { state: "set" }, meta: {} } });
    });
    await page.goto(`/setup#${tokenA}`);
    await expect(page.getByText("e2e_link_a")).toBeVisible();
    return { submitted, release };
  }

  test("形の違うリンクでも、前のリンクと入力を捨てて、使えないことを示す", async ({ page }) => {
    const { submitted } = await openFirstLink(page);
    await fillSecret(newPassword(page), randomPassword());

    // 画面内の移動は、リンクの切り替えとして扱わない。戻っても入力を保つ。
    await page.getByRole("link", { name: "本文へ移動" }).press("Enter");
    await expect(page).toHaveURL(/#entry-main$/);
    await page.goBack();
    await expect(page.getByText("e2e_link_a")).toBeVisible();
    await expect(newPassword(page)).not.toHaveValue("");

    await openLink(page, tokenB.slice(0, 20));
    await expect(unusable(page)).toBeFocused();
    await expect(page.getByText("e2e_link_a")).toHaveCount(0);
    await expect(newPassword(page)).toHaveCount(0);

    // その後に正しいリンクを開けば、入力は空の状態から始まる。
    await openLink(page, tokenB);
    await expect(input(page)).toBeFocused();
    await expect(page.getByText("e2e_link_b")).toBeVisible();
    await expectSecretValue(newPassword(page), "");
    expect(submitted).toEqual([]);
  });

  test("前のリンクの遅れた応答で、新しいリンクの画面を変えない", async ({ page }) => {
    const { submitted, release } = await openFirstLink(page);
    await choosePassword(page, randomPassword());
    await expect.poll(() => submitted).toEqual([tokenA]);

    await openLink(page, tokenB);
    await expect(page.getByText("e2e_link_b")).toBeVisible();
    await fillSecret(newPassword(page), randomPassword());
    const responded = page.waitForResponse((response) => response.url().endsWith("/api/v1/password-setup"));
    release();
    await (await responded).finished();
    // 応答の処理が終わるまで待ってから、画面が変わっていないことを確かめる。
    await page.waitForTimeout(300);
    await expect(done(page)).toHaveCount(0);
    await expect(page.getByText("e2e_link_b")).toBeVisible();
    await expect(newPassword(page)).not.toHaveValue("");
    expect(new URL(page.url()).hash).toBe(`#${tokenB}`);

    // 設定が済んだ後に形の違うリンクを開いても、前の利用者の完了の画面を残さない。
    await choosePassword(page, randomPassword());
    await expect(done(page)).toBeFocused();
    expect(submitted).toEqual([tokenA, tokenB]);
    await openLink(page, "broken");
    await expect(unusable(page)).toBeFocused();
  });
});

test("アプリ管理者には、発行の画面・ログインID・設定用リンクの操作を見せない（AC-12）", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s_mgr");
  await page.goto("/admin/users");
  await expect(page.getByText("公開表示名・ユーザーIDから探します。")).toBeVisible();
  await expect(page.getByRole("link", { name: "アカウントを発行" })).toHaveCount(0);
  await page.goto("/admin/users?q=poc_s002");
  await expect(page.getByText("条件に一致する利用者はいません。")).toBeVisible();
  await page.goto(`/admin/users/${await userIdOf("poc_s002")}`);
  await expect(page.getByRole("region", { name: "利用者の情報" })).toBeVisible();
  await expect(page.getByText("ログインID")).toHaveCount(0);
  await expect(page.getByText("パスワードの設定用リンク")).toHaveCount(0);
  await page.goto("/admin/users/new");
  await expect(page.getByRole("heading", { level: 1, name: "アカウントを発行" })).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("権限");
});
