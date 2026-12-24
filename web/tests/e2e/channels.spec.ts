import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createChannel, retireChannels, userIdOf } from "./database";
import { expectErrorAtFocus, openWithEnter, recordFieldFocus } from "./dialog";
import { holdScripts } from "./hydration";
import { canonicalOrigin, signIn } from "./session";

/**
 * チャンネルの一覧・詳細・作成（CH-01〜03、#157）を実セッションで確認する。
 * 準備手順は docs/development/quality-and-poc.md の「ホストでのE2E」を参照する。seed のパスワードを記録に残さないため、
 * トレースなどを無効にする。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

/** テストごとのチャンネル名（20文字以内）の先頭。 */
let prefix: string;
test.beforeEach(() => {
  prefix = `e2e${randomUUID().slice(0, 8)}`;
});
test.afterEach(() => retireChannels(prefix));

/** 更新の要求に、本番ビルドが受け付ける正規オリジンを付けて送る。 */
async function allowMutations(page: Page, baseURL: string) {
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.context().route(/\/api\/v1\/(?:admin\/)?channel/, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });
}

const channelMenu = (page: Page) => page.getByRole("button", { name: "チャンネルのその他の操作" });
const commentWith = (page: Page, body: string) => page.getByRole("article").filter({ hasText: body });

/** 「…」のメニューを開き、項目を選ぶ。 */
async function select(scope: Locator | Page, menu: Locator, item: string) {
  await menu.click();
  await scope.getByRole("button", { name: item, exact: true }).click();
}

const overflows = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

/** すでにある `role="status"` の中で変わった文字を記録する。文字の入った領域が後から加わっただけのもの（読み上げられないことがある）は記録しない。 */
async function recordAnnouncements(page: Page) {
  await page.evaluate(() => {
    const announced: string[] = [];
    Object.assign(window, { announced });
    new MutationObserver((records) => {
      for (const { target } of records) {
        const region = (target instanceof Element ? target : target.parentElement)?.closest('[role="status"]');
        if (region?.textContent) announced.push(region.textContent);
      }
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
  });
}

/** 案内を読み上げ用の領域で伝え、画面には見える大きさで出していないこと。先に recordAnnouncements を呼ぶ。 */
async function expectSpokenOnly(page: Page, text: RegExp) {
  const spoken = page.getByRole("status").filter({ hasText: text });
  await expect(spoken).toHaveCount(1);
  expect((await spoken.boundingBox())!.height).toBeLessThanOrEqual(1);
  const announced = await page.evaluate(() => (window as unknown as { announced: string[] }).announced);
  expect(announced).toContainEqual(expect.stringMatching(text));
}

test("モバイルでキーボードを使って匿名のチャンネルを作り、匿名と名前で書き込み、削除できる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_s001");
  await allowMutations(page, baseURL!);
  await page.goto("/channels");
  await expect(page.getByRole("heading", { level: 1, name: "チャンネル" })).toBeVisible();
  expect(await overflows(page)).toBe(false);

  // CH-03 作成。
  const dialog = page.getByRole("dialog", { name: "チャンネルを作成" });
  await openWithEnter(page.getByRole("button", { name: "チャンネルを作成" }), dialog);
  const name = dialog.getByRole("textbox", { name: /チャンネル名/ });
  await expect(name).toBeFocused();
  await recordFieldFocus(page);
  await dialog.getByRole("button", { name: "作成する" }).press("Enter");
  await expectErrorAtFocus(page, "チャンネル名を入力してください。");
  await name.fill("雑談");
  await name.press("Enter");
  await expect(name).toHaveAccessibleDescription(/同じ名前のチャンネルがあります。別の名前にしてください。/);
  await name.fill(`${prefix}匿名`);
  await dialog.getByRole("textbox", { name: /説明/ }).fill("E2Eの説明");
  await dialog.getByRole("checkbox", { name: "匿名で作成する" }).press("Space");
  await name.press("Enter");

  const title = page.getByRole("heading", { level: 1, name: `${prefix}匿名` });
  await expect(title).toBeFocused();
  await expect(page.getByText("チャンネルを匿名で作成しました。")).toBeVisible();
  await page.getByRole("button", { name: "チャンネルの情報" }).press("Enter");
  await expect(page.locator("#channel-info")).toContainText(/匿名#[0-9a-f]{4}（あなた）/);

  // 匿名の書き込み。送信の前に記号を示し、送信した後もオンのままにする。
  const field = page.getByRole("textbox", { name: `#${prefix}匿名 に書き込む` });
  const toggle = page.getByRole("switch", { name: /^匿名/ });
  await page.getByRole("button", { name: "送信" }).press("Enter");
  await expectErrorAtFocus(page, "書き込む内容を入力してください。");
  await toggle.press("Space");
  await expect(toggle).toBeChecked();
  await expect(page.getByText(/「匿名#[0-9a-f]{4}」として書き込みます。/)).toBeVisible();
  await field.fill("1行目");
  await field.press("Enter");
  await field.pressSequentially("2行目");
  await recordAnnouncements(page);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const anonymous = page.getByRole("article", { name: /^匿名#[0-9a-f]{4}さんのコメント$/ });
  await expect(anonymous).toContainText("（あなた）");
  await expect(anonymous.getByText("2行目", { exact: true })).toBeVisible();
  // 送信できたことは読み上げだけで伝え、画面に案内の面を出さない。作成の案内も残さない。
  await expectSpokenOnly(page, /^匿名#[0-9a-f]{4} として書き込みました。$/);
  await expect(page.getByText("チャンネルを匿名で作成しました。")).toHaveCount(0);
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(toggle).toBeChecked();

  // 名前のある書き込みは、匿名の書き込みとまとめない。
  await toggle.press("Space");
  await field.fill("名前で書く https://example.com/a");
  await page.getByRole("button", { name: "送信" }).click();
  const named = commentWith(page, "名前で書く");
  await expect(named.locator('a[href^="/users/"]')).toBeVisible();
  await expect(named.getByRole("link", { name: /https:\/\/example\.com\/a\s*（外部サイトが新しいタブで開きます）/ }))
    .toHaveAttribute("rel", "noopener noreferrer");
  expect(await overflows(page)).toBe(false);

  await select(named, named.getByRole("button", { name: /のその他の操作$/ }), "コメントを削除");
  await page.getByRole("dialog", { name: "コメントを削除" }).getByRole("button", { name: "削除する" }).press("Enter");
  await expect(page.getByText("コメントを削除しました。")).toBeVisible();
  await expect(commentWith(page, "削除されたコメント")).toBeFocused();
  await page.reload();
  await expect(commentWith(page, "削除されたコメント")).toBeVisible();
  await expect(page.getByText("名前で書く")).toHaveCount(0);

  await page.getByRole("link", { name: "チャンネル一覧へ" }).click();
  await expect(page).toHaveURL(/\/channels$/);
  await expect(page.getByRole("link", { name: new RegExp(`${prefix}匿名`) })).toBeVisible();
});

test("匿名の記号を確保できないときは、匿名のまま送信を止め、やり直すか自分でオフにするまで書き込まない", async ({ page, baseURL }) => {
  const { channelId } = await createChannel(`${prefix}失敗`, "poc_a001");
  await signIn(page, baseURL!, "poc_s001");
  await allowMutations(page, baseURL!);
  let failing = true;
  const posts: unknown[] = [];
  await page.context().route(/\/anonymous-alias$/, (route) => failing ? route.abort() : route.fallback());
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/comments")) posts.push(request.postDataJSON());
  });
  await page.goto(`/channels/${channelId}`);
  const toggle = page.getByRole("switch");
  const field = page.getByRole("textbox", { name: /に書き込む$/ });
  const send = page.getByRole("button", { name: "送信" });
  const retry = page.getByRole("button", { name: "もう一度確認する" });
  await toggle.click();
  await field.fill("名前を出したくない");
  await expect(page.getByText("匿名の記号を確認できませんでした。")).toBeVisible();
  await expect(toggle).toBeChecked();
  await expect(send).toBeDisabled();
  await retry.press("Enter");
  await expect(retry).toBeVisible();
  await expect(toggle).toBeChecked();

  // 本人がオフにしたときだけ、名前で書き込める状態になる。
  await toggle.click();
  await expect(retry).toHaveCount(0);
  await expect(send).toBeEnabled();
  await toggle.click();
  await expect(retry).toBeVisible();
  expect(posts).toEqual([]);

  failing = false;
  await retry.press("Enter");
  await expect(field).toBeFocused();
  await expect(page.getByText(/「匿名#[0-9a-f]{4}」として書き込みます。/)).toBeVisible();
  await send.click();
  await expect(commentWith(page, "名前を出したくない")).toContainText(/匿名#[0-9a-f]{4}（あなた）/);
  expect(posts).toEqual([{ body: "名前を出したくない", anonymous: true }]);
});

test("画面が動き始める前に入力した書き込みを保ち、欄の高さを合わせ、続きをキーボードで入力して送信できる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { channelId } = await createChannel(`${prefix}早い入力`, "poc_s001");
  await signIn(page, baseURL!, "poc_s001");
  await allowMutations(page, baseURL!);
  const startScripts = await holdScripts(page);
  await page.goto(`/channels/${channelId}`, { waitUntil: "commit" });
  const field = page.getByRole("textbox", { name: /に書き込む$/ });
  await field.pressSequentially("1行目");
  await page.keyboard.press("Enter");
  await page.keyboard.type("2行目");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3行目");

  await startScripts();
  // 入力した行がすべて見える高さになる。
  await expect.poll(() => field.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(0);
  await expect(field).toBeFocused();
  await page.keyboard.type("の続き");
  await expect(field).toHaveValue("1行目\n2行目\n3行目の続き");
  expect(await overflows(page)).toBe(false);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const posted = commentWith(page, "3行目の続き");
  await expect(posted).toContainText("1行目");
  await expect(posted).toContainText("2行目");
  await expect(field).toHaveValue("");
});

test("過去の書き込みから匿名で書き込むと最新の表示へ移り、匿名はオンのまま。別のチャンネルではオフから始まる", async ({ page, baseURL }) => {
  const { channelId, commentIds } = await createChannel(`${prefix}過去`, "poc_a001",
    { comments: Array.from({ length: 60 }, (_, index) => ({ username: "poc_a001", body: `過去${index + 1}番` })) });
  await createChannel(`${prefix}別`, "poc_a001");
  await signIn(page, baseURL!, "poc_s001");
  await allowMutations(page, baseURL!);
  await page.goto(`/channels/${channelId}?comment=${commentIds[4]}`);
  await expect(page.getByRole("link", { name: "最新の書き込みを表示" })).toBeVisible();
  const toggle = page.getByRole("switch");
  const field = page.getByRole("textbox", { name: /に書き込む$/ });
  const send = page.getByRole("button", { name: "送信" });
  await toggle.click();
  await expect(page.getByText(/として書き込みます。/)).toBeVisible();
  await field.fill("過去から匿名");
  await recordAnnouncements(page);
  await send.click();
  await expect(page).toHaveURL(new RegExp(`/channels/${channelId}$`));
  await expect(commentWith(page, "過去から匿名")).toContainText("（あなた）");
  await expectSpokenOnly(page, /^匿名#[0-9a-f]{4} として書き込みました。$/);
  await expect(toggle).toBeChecked();
  await field.fill("続けて匿名");
  await send.click();
  await expect(page.getByRole("article", { name: /^匿名#[0-9a-f]{4}さんのコメント$/ })).toHaveCount(2);

  await page.getByRole("navigation", { name: "チャンネル一覧" }).getByRole("link", { name: new RegExp(`${prefix}別`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${prefix}別` })).toBeVisible();
  await expect(toggle).not.toBeChecked();
});

test("指定した書き込みが最新のページから外れる境目で書き込んでも、間の書き込みが抜けない", async ({ page, baseURL }) => {
  const { channelId, commentIds } = await createChannel(`${prefix}境目`, "poc_s001",
    { comments: Array.from({ length: 50 }, (_, index) => ({ username: "poc_s001", body: `境目${index + 1}番` })) });
  await signIn(page, baseURL!, "poc_s001");
  await allowMutations(page, baseURL!);
  await page.goto(`/channels/${channelId}?comment=${commentIds[0]}`);
  await expect(page.locator(`#comment-${commentIds[0]}`)).toBeFocused();
  await expect(page.getByRole("article")).toHaveCount(50);

  // 開いている間に、ほかの利用者が51件目を書き込む。
  const other = await page.context().browser()!.newContext({ baseURL });
  const otherPage = await other.newPage();
  await signIn(otherPage, baseURL!, "poc_a001");
  const posted = await otherPage.request.post(`/api/v1/channels/${channelId}/comments`, {
    headers: { Origin: canonicalOrigin ?? new URL(baseURL!).origin, "Idempotency-Key": randomUUID() },
    data: { body: "ほかの人の51件目", anonymous: false },
  });
  expect(posted.ok()).toBe(true);
  await other.close();

  await page.getByRole("textbox", { name: /に書き込む$/ }).fill("自分の52件目");
  await page.getByRole("button", { name: "送信" }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${channelId}$`));
  await expect(page.getByText("自分の52件目", { exact: true })).toBeInViewport();
  await expect(page.getByText("ほかの人の51件目", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "以前の書き込みを表示" }).click();
  await expect(page.getByRole("article")).toHaveCount(52);
  await expect(page.getByText("境目1番", { exact: true })).toBeVisible();
});

test("匿名の書き手が誰かは、ほかの利用者の画面にも応答にも出ない", async ({ page, baseURL }) => {
  const writerId = await userIdOf("poc_s001");
  const { channelId, commentIds, aliasOf } = await createChannel(`${prefix}秘匿`, "poc_s001",
    { anonymous: true, comments: [{ username: "poc_s001", body: "だれかの書き込み", anonymous: true }] });
  await signIn(page, baseURL!, "poc_a001");
  await page.goto(`/channels/${channelId}`);
  const comment = commentWith(page, "だれかの書き込み");
  await expect(comment).toContainText(`匿名#${aliasOf("poc_s001")}`);
  await expect(comment.getByRole("link")).toHaveCount(0);
  await expect(comment).not.toContainText("（あなた）");
  for (const path of [`/channels/${channelId}`, `/api/v1/channels/${channelId}`, `/api/v1/channels/${channelId}/comments`,
    `/api/v1/channel-comments/${commentIds[0]}`, "/channels"]) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    expect(await response.text(), path).not.toContain(writerId);
  }

  // 通報はできるが、書き手の確認・削除・非表示はできない。
  await comment.getByRole("button", { name: /のその他の操作$/ }).click();
  for (const item of ["コメントを削除", "コメントを非表示にする", "ユーザーを確認"]) {
    await expect(comment.getByRole("button", { name: item })).toHaveCount(0);
  }
  await comment.getByRole("button", { name: "コメントを通報" }).click();
  await expect(page.getByRole("dialog", { name: /コメントを通報/ })).toBeVisible();
});

test("学校管理者は匿名の書き手を確認でき、コメントとチャンネルを非表示・復元できる", async ({ page, baseURL }) => {
  const writerId = await userIdOf("poc_s001");
  const { channelId, aliasOf } = await createChannel(`${prefix}管理`, "poc_s001",
    { comments: [{ username: "poc_s001", body: "確認する書き込み", anonymous: true }] });
  await signIn(page, baseURL!, "poc_school");
  await allowMutations(page, baseURL!);
  await page.goto(`/channels/${channelId}`);
  await expect(page.getByRole("textbox", { name: /に書き込む$/ })).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);

  const comment = commentWith(page, "確認する書き込み");
  const menu = comment.getByRole("button", { name: /のその他の操作$/ });
  await select(comment, menu, "ユーザーを確認");
  const reveal = page.getByRole("dialog", { name: `匿名#${aliasOf("poc_s001")} のユーザー` });
  await expect(reveal).toContainText(writerId);
  await expect(reveal.locator(`a[href="/admin/users/${writerId}"]`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reveal).toBeHidden();
  await expect(menu).toBeFocused();
  await expect(page.getByText(writerId)).toHaveCount(0);

  await select(comment, menu, "コメントを非表示にする");
  const hideComment = page.getByRole("dialog");
  await hideComment.getByRole("textbox").fill("E2Eの確認");
  await hideComment.getByRole("button", { name: "非表示にする" }).click();
  await expect(comment).toContainText("管理者により非表示になっています。");
  await select(comment, menu, "コメントを復元する");
  await page.getByRole("dialog").getByRole("textbox").fill("E2Eの確認");
  await page.getByRole("dialog").getByRole("button", { name: "復元する" }).click();
  await expect(comment).not.toContainText("管理者により非表示になっています。");

  await select(page, channelMenu(page), "チャンネルを非表示にする");
  await page.getByRole("dialog").getByRole("textbox").fill("E2Eの確認");
  await page.getByRole("dialog").getByRole("button", { name: "非表示にする" }).click();
  await expect(page.getByText("このチャンネルには書き込めません。")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "チャンネル一覧" }).getByText(`${prefix}管理`)).toHaveCount(0);

  // 権限のない利用者には、名前を出さずに状態だけを示す。
  await page.context().clearCookies();
  await signIn(page, baseURL!, "poc_a001");
  await page.goto(`/channels/${channelId}`);
  await expect(page.getByText("このチャンネルは現在表示できません。")).toBeVisible();
  await expect(page.getByText(`${prefix}管理`)).toHaveCount(0);
});

test("ほかの人の書き込みがあるチャンネルの削除では、件数を示し、確認の後に増えたら確認し直す", async ({ page, baseURL }) => {
  const { channelId } = await createChannel(`${prefix}削除`, "poc_s001",
    { comments: [{ username: "poc_a001", body: "ほかの人" }, { username: "poc_s001", body: "自分" }] });
  await signIn(page, baseURL!, "poc_s001");
  await allowMutations(page, baseURL!);
  await page.goto(`/channels/${channelId}`);
  await select(page, channelMenu(page), "チャンネルを削除");
  const dialog = page.getByRole("dialog", { name: "チャンネルを削除" });
  await expect(dialog).toContainText("ほかの人の書き込み 1件も表示されなくなります。");

  // ダイアログを開いている間に、ほかの利用者が書き込む。
  const other = await page.context().browser()!.newContext({ baseURL });
  const otherPage = await other.newPage();
  await signIn(otherPage, baseURL!, "poc_a001");
  const posted = await otherPage.request.post(`/api/v1/channels/${channelId}/comments`, {
    headers: { Origin: canonicalOrigin ?? new URL(baseURL!).origin, "Idempotency-Key": randomUUID() },
    data: { body: "後から", anonymous: false },
  });
  expect(posted.ok()).toBe(true);
  await other.close();

  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(dialog).toContainText("確認の後に内容が更新されました。");
  await expect(dialog).toContainText("ほかの人の書き込み 2件も表示されなくなります。");
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(page).toHaveURL(/\/channels$/);
  await expect(page.getByText(`チャンネル「${prefix}削除」を削除しました。`)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "チャンネル" })).toBeFocused();
  await page.goto(`/channels/${channelId}`);
  await expect(page.getByText("このチャンネルは削除されました。")).toBeVisible();
});

test("開くと最新の書き込みを表示し、以前の書き込みを読み足せる。指定した書き込みには直接移動する", async ({ page, baseURL }) => {
  const { channelId, commentIds } = await createChannel(`${prefix}長い名前の履歴ああ`, "poc_s001",
    { comments: Array.from({ length: 120 }, (_, index) => ({ username: "poc_s001", body: `書き込み${index + 1}番` })) });
  await signIn(page, baseURL!, "poc_a001");
  await allowMutations(page, baseURL!);
  await page.goto(`/channels/${channelId}`);
  const latest = page.getByText("書き込み120番", { exact: true });
  await expect(latest).toBeInViewport();
  // 匿名の案内で入力欄が高くなっても、最新の書き込みは欄の裏に隠れない。
  const composer = page.getByRole("form", { name: /に書き込む$/ });
  const gap = async () => (await composer.boundingBox())!.y - (await latest.evaluate((element) => element.getBoundingClientRect().bottom));
  expect(await gap()).toBeGreaterThanOrEqual(0);
  await page.getByRole("switch").click();
  await expect(page.getByText(/として書き込みます。/)).toBeVisible();
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  await page.getByRole("switch").click();
  await expect(page.getByRole("article")).toHaveCount(50);
  const older = page.getByRole("button", { name: "以前の書き込みを表示" });
  await older.click();
  await expect(page.getByRole("article")).toHaveCount(100);
  await expect(page.getByText("書き込み71番", { exact: true })).toBeInViewport();
  await older.click();
  await expect(page.getByRole("article")).toHaveCount(120);
  await expect(older).toHaveCount(0);
  await page.getByRole("textbox", { name: /に書き込む$/ }).fill("最後に書く");
  await page.getByRole("button", { name: "送信" }).click();
  await expect(page.getByText("最後に書く", { exact: true })).toBeInViewport();
  await expect(page.getByRole("article")).toHaveCount(121);

  // 長い名前でも、一覧の行は枠に収まる（右端の時刻が切れない）。
  const list = page.getByRole("complementary", { name: "チャンネルの一覧" });
  expect(await list.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

  await page.goto(`/channels/${channelId}?comment=${commentIds[9]}`);
  const target = page.locator(`#comment-${commentIds[9]}`);
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await page.getByRole("link", { name: "最新の書き込みを表示" }).click();
  await expect(page.getByText("最後に書く", { exact: true })).toBeInViewport();
});
