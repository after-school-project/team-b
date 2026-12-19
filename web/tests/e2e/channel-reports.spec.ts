import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createChannel, reportCaseIdOf, retireChannels, userIdOf } from "./database";
import { canonicalOrigin, signIn } from "./session";

/**
 * チャンネル・コメントの通報と、通報案件からの対応（MD-01・AD-08・AD-09・AD-17、#157）を実セッションで確認する。
 * seed のパスワードを記録に残さないため、トレースなどを無効にする。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

let prefix: string;
test.beforeEach(() => {
  prefix = `e2e${randomUUID().slice(0, 8)}`;
});
test.afterEach(() => retireChannels(prefix));

/** 利用者ごとに独立したセッションの画面を開く。更新の要求には、本番ビルドが受け付ける正規オリジンを付ける。 */
async function openAs(browser: Browser, baseURL: string, username: string): Promise<Page> {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route(/\/api\/v1\/(?:admin\/)?(?:channel|report)/, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });
  await signIn(page, baseURL, username);
  return page;
}

/** 通報ダイアログを、理由の選択から受付完了まで進めて閉じる。 */
async function submitReport(page: Page, heading: string, subject: string) {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: heading })).toBeVisible();
  await expect(dialog).toContainText(subject);
  await dialog.getByRole("combobox").selectOption("harassment");
  await dialog.getByRole("textbox").fill("チャンネルの通報の確認用です。");
  await dialog.getByRole("button", { name: "送信前の確認へ" }).click();
  await expect(dialog.getByRole("heading", { name: "通報内容の確認" })).toBeFocused();
  await dialog.getByRole("button", { name: "通報を送信" }).click();
  await expect(dialog.getByRole("heading", { name: "通報を受け付けました" })).toBeFocused();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(dialog).toHaveCount(0);
}

/** チャンネルの「…」から項目を選ぶ。 */
async function select(page: Page, item: string) {
  await page.getByRole("button", { name: "チャンネルのその他の操作" }).click();
  await page.getByRole("button", { name: item, exact: true }).click();
}

/** 案件概要の非表示・復元のダイアログに理由を入れて確定する。 */
async function changeVisibility(page: Page, button: string, confirm: "非表示にする" | "復元する", done: string) {
  await page.getByRole("button", { name: button, exact: true }).press("Enter");
  const dialog = page.getByRole("dialog", { name: button });
  await dialog.getByRole("textbox").fill("E2Eの確認用の理由");
  await dialog.getByRole("button", { name: confirm, exact: true }).click();
  await expect(page.getByRole("region", { name: "案件概要" }).getByRole("status")).toHaveText(done);
  await expect(page.getByRole("region", { name: "案件概要" }).getByRole("status")).toBeFocused();
}

test("匿名のコメントを通報すると、アプリ管理者が案件で書き手と証拠を確かめ、非表示・復元でき、書き手は通知から開ける", async ({ browser, baseURL }) => {
  const writerId = await userIdOf("poc_s001");
  const body = `${prefix}の通報する書き込み`;
  const { channelId, commentIds: [commentId], aliasOf } = await createChannel(`${prefix}通報`, "poc_s002",
    { comments: [{ username: "poc_s001", body, anonymous: true }] });
  const alias = `匿名#${aliasOf("poc_s001")}`;

  const reporter = await openAs(browser, baseURL!, "poc_a001");
  await reporter.setViewportSize({ width: 375, height: 812 });
  await reporter.goto(`/channels/${channelId}`);
  const more = reporter.getByRole("button", { name: `${alias}さんのコメントのその他の操作` });
  await more.press("Enter");
  await reporter.getByRole("button", { name: "コメントを通報" }).press("Enter");
  await submitReport(reporter, "コメントを通報", `${alias}：${body}`);
  await expect(more).toBeFocused();
  expect(await reporter.content()).not.toContain(writerId);

  const casePath = `/admin/reports/${await reportCaseIdOf(commentId, "channel_comment")}`;
  const admin = await openAs(browser, baseURL!, "poc_s_mgr");
  await admin.goto("/admin/reports?targetType=channel_comment");
  const row = admin.locator(`a[href="${casePath}"]`);
  await expect(row).toHaveAccessibleName(alias);
  await row.click();
  await expect(admin.getByRole("heading", { name: "チャンネルのコメントへの通報", level: 1 })).toBeVisible();
  const overview = admin.getByRole("region", { name: "案件概要" });
  await expect(overview).toContainText(`${alias} → はる（${writerId}）`);
  await expect(overview).toContainText("利用者には書き手を表示していません。");
  const targetPath = `/channels/${channelId}?comment=${commentId}`;
  await expect(overview.getByRole("link", { name: "対象を開く" })).toHaveAttribute("href", targetPath);
  await admin.getByRole("link", { name: /取得日時.*の証拠/ }).click();
  const evidence = admin.locator("#evidence-content");
  await expect(evidence).toContainText(body);
  await expect(evidence).toContainText(alias);
  await expect(evidence).not.toContainText(writerId);
  for (const width of [320, 375, 1280]) {
    await admin.setViewportSize({ width, height: 812 });
    expect(await admin.evaluate(() => document.documentElement.scrollWidth), `幅${width}px`).toBeLessThanOrEqual(width);
  }

  await changeVisibility(admin, "コメントを非表示にする", "非表示にする", "非表示にしました。");
  await expect(admin.getByRole("region", { name: /^対応履歴/ })).toContainText("チャンネル・コメントを非表示");
  await expect(overview).toContainText("非表示");

  // 一覧では、非表示になった匿名の対象の書き手の利用者IDを出さない。
  const list = await admin.context().newPage();
  await list.goto("/admin/reports?targetType=channel_comment");
  await expect(list.locator(`a[href="${casePath}"]`)).toHaveAccessibleName("非表示のチャンネルのコメント");
  await expect(list.getByText(writerId)).toHaveCount(0);

  // 書き手には理由が通知され、通知から対象のコメントを開ける。
  const writer = await openAs(browser, baseURL!, "poc_s001");
  await writer.goto("/notifications");
  const notice = writer.getByRole("listitem").filter({ hasText: "E2Eの確認用の理由" }).first();
  await expect(notice).toContainText("チャンネル");
  // 画面の準備が終わる前の操作は効かないため、移動するまで押し直す。
  await expect(async () => {
    if (new URL(writer.url()).pathname === "/notifications") await notice.getByRole("button").first().click({ timeout: 1000 });
    await expect(writer).toHaveURL(targetPath, { timeout: 2000 });
  }).toPass({ timeout: 10000 });
  await expect(writer.getByRole("article").filter({ hasText: body })).toContainText("管理者により非表示になっています。");

  await changeVisibility(admin, "コメントを復元する", "復元する", "復元しました。");
  await expect(admin.getByRole("button", { name: "コメントを非表示にする" })).toBeVisible();

  // 書き手が削除すると、アプリ管理者には通報の詳細と証拠を出さず、学校管理者だけが確かめられる。
  await writer.goto(targetPath);
  await writer.getByRole("button", { name: `${alias}さんのコメントのその他の操作` }).click();
  await writer.getByRole("button", { name: "コメントを削除" }).click();
  await writer.getByRole("dialog").getByRole("button", { name: /削除/ }).click();
  // 確認ダイアログの説明にも同じ語があるため、ダイアログが閉じてから確かめる。
  await expect(writer.getByRole("dialog")).toHaveCount(0);
  await expect(writer.getByRole("article").filter({ hasText: "削除されたコメント" })).toBeVisible();
  await admin.goto(casePath);
  await expect(overview).toContainText("削除済み");
  await expect(admin.getByText("詳細は学校管理者が確認できます。")).toBeVisible();
  await expect(admin.getByRole("region", { name: /^保全済みの証拠/ })).toHaveCount(0);
  await expect(overview.getByRole("link", { name: "対象を開く" })).toHaveCount(0);
  await expect(overview.getByRole("button")).toHaveCount(0);
  const redacted = await (await admin.request.get(casePath)).text();
  expect(redacted).not.toContain(body);
  expect(redacted).not.toContain("チャンネルの通報の確認用です。");
  const school = await openAs(browser, baseURL!, "poc_school");
  await school.goto(casePath);
  const schoolOverview = school.getByRole("region", { name: "案件概要" });
  await expect(schoolOverview).toContainText("削除済み");
  await expect(schoolOverview).toContainText(`${alias} → はる（${writerId}）`);
  await expect(schoolOverview.getByRole("link", { name: "対象を開く" })).toHaveCount(0);
  await expect(schoolOverview.getByRole("button")).toHaveCount(0);
  await school.getByRole("link", { name: /取得日時.*の証拠/ }).first().click();
  await expect(school.locator("#evidence-content")).toContainText(body);
  for (const page of [reporter, admin, writer, school]) await page.context().close();
});

test("匿名で作られたチャンネルを通報でき、案件から非表示・復元できる。既定のチャンネル本体には通報を出さない", async ({ browser, baseURL }) => {
  const creatorId = await userIdOf("poc_s001");
  const name = `${prefix}作成`;
  const { channelId, aliasOf } = await createChannel(name, "poc_s001", { anonymous: true });
  const reporter = await openAs(browser, baseURL!, "poc_a001");
  await reporter.goto("/channels");
  await reporter.getByRole("navigation", { name: "チャンネル一覧" }).getByRole("link", { name: /雑談/ }).click();
  await expect(reporter.getByRole("heading", { name: /雑談/, level: 1 })).toBeVisible();
  await expect(reporter.getByRole("button", { name: "チャンネルを通報", includeHidden: true })).toHaveCount(0);
  await reporter.goto(`/channels/${channelId}`);
  await reporter.getByRole("button", { name: "チャンネルのその他の操作" }).click();
  await reporter.getByRole("button", { name: "チャンネルを通報" }).click();
  await submitReport(reporter, "チャンネルを通報", `#${name}`);

  const admin = await openAs(browser, baseURL!, "poc_school");
  await admin.goto(`/admin/reports/${await reportCaseIdOf(channelId, "channel")}`);
  await expect(admin.getByRole("heading", { name: "チャンネルへの通報", level: 1 })).toBeVisible();
  const overview = admin.getByRole("region", { name: "案件概要" });
  await expect(overview).toContainText(`匿名#${aliasOf("poc_s001")} → はる（${creatorId}）`);
  await expect(overview.getByRole("link", { name: "対象を開く" })).toHaveAttribute("href", `/channels/${channelId}`);
  await admin.getByRole("link", { name: /取得日時.*の証拠/ }).click();
  await expect(admin.locator("#evidence-content")).toContainText(name);
  await changeVisibility(admin, "チャンネルを非表示にする", "非表示にする", "非表示にしました。");
  await reporter.reload();
  await expect(reporter.getByText("このチャンネルは現在表示できません。")).toBeVisible();
  await changeVisibility(admin, "チャンネルを復元する", "復元する", "復元しました。");
  await reporter.reload();
  await expect(reporter.getByRole("heading", { name: new RegExp(name), level: 1 })).toBeVisible();
  for (const page of [reporter, admin]) await page.context().close();
});

test("ほかのアプリ管理者の非表示のチャンネルにあるコメントでも、アプリ管理者が案件から非表示・復元できる", async ({ browser, baseURL }) => {
  const { channelId, commentIds: [commentId] } = await createChannel(`${prefix}親非表示`, "poc_a_mgr",
    { comments: [{ username: "poc_s001", body: "親が非表示になる書き込み" }] });
  const reporter = await openAs(browser, baseURL!, "poc_a001");
  await reporter.goto(`/channels/${channelId}`);
  await reporter.getByRole("button", { name: "はるさんのコメントのその他の操作" }).click();
  await reporter.getByRole("button", { name: "コメントを通報" }).click();
  await submitReport(reporter, "コメントを通報", "はる：親が非表示になる書き込み");

  const casePath = `/admin/reports/${await reportCaseIdOf(commentId, "channel_comment")}`;
  const school = await openAs(browser, baseURL!, "poc_school");
  await school.goto(`/channels/${channelId}`);
  await select(school, "チャンネルを非表示にする");
  await school.getByRole("dialog").getByRole("textbox").fill("E2Eの確認用の理由");
  await school.getByRole("dialog").getByRole("button", { name: "非表示にする", exact: true }).click();
  await expect(school.getByText("このチャンネルには書き込めません。")).toBeVisible();

  const admin = await openAs(browser, baseURL!, "poc_s_mgr");
  await admin.goto(casePath);
  const overview = admin.getByRole("region", { name: "案件概要" });
  await expect(overview).toContainText("非表示");
  // 匿名でない対象には、匿名の書き手の行を出さない。
  await expect(overview.getByText("匿名の書き手")).toHaveCount(0);
  // チャンネルの中身は見られないためリンクは出さないが、措置の可否は書き手で決まるため、親の復元の前に非表示にできる。
  await expect(overview.getByRole("link", { name: "対象を開く" })).toHaveCount(0);
  await changeVisibility(admin, "コメントを非表示にする", "非表示にする", "非表示にしました。");
  await expect(admin.getByRole("region", { name: /^対応履歴/ })).toContainText("チャンネル・コメントを非表示");
  await expect(overview.getByRole("button", { name: "コメントを復元する" })).toBeVisible();
  await select(school, "チャンネルを復元する");
  await school.getByRole("dialog").getByRole("button", { name: "復元する", exact: true }).click();
  await expect(school.getByText("このチャンネルには書き込めません。")).toHaveCount(0);
  await reporter.reload();
  await expect(reporter.getByText("表示できないコメント")).toBeVisible();
  await expect(reporter.getByText("親が非表示になる書き込み")).toHaveCount(0);
  await admin.reload();
  await expect(overview.getByRole("link", { name: "対象を開く" })).toBeVisible();
  await changeVisibility(admin, "コメントを復元する", "復元する", "復元しました。");
  await reporter.reload();
  await expect(reporter.getByText("親が非表示になる書き込み")).toBeVisible();
  await school.goto(casePath);
  await expect(school.getByRole("link", { name: "対象を開く" })).toHaveAttribute("href", `/channels/${channelId}?comment=${commentId}`);
  for (const page of [reporter, school, admin]) await page.context().close();
});

test("プロフィールが非表示の書き手の公開中のコメントを、案件一覧で「非表示」と示さない", async ({ browser, baseURL }) => {
  const { channelId, commentIds: [commentId] } = await createChannel(`${prefix}表示名`, "poc_s002",
    { comments: [{ username: "poc_hidden", body: "公開中の書き込み" }] });
  const reporter = await openAs(browser, baseURL!, "poc_a001");
  await reporter.goto(`/channels/${channelId}`);
  await reporter.getByRole("button", { name: /さんのコメントのその他の操作$/ }).click();
  await reporter.getByRole("button", { name: "コメントを通報" }).click();
  await submitReport(reporter, "コメントを通報", "公開中の書き込み");

  const admin = await openAs(browser, baseURL!, "poc_s_mgr");
  await admin.goto("/admin/reports?targetType=channel_comment");
  const row = admin.locator(`a[href="/admin/reports/${await reportCaseIdOf(commentId, "channel_comment")}"]`);
  await expect(row).toHaveText("表示名非公開");
  await expect(row).toHaveAccessibleName("表示名非公開のチャンネルのコメント");
  await row.click();
  await changeVisibility(admin, "コメントを非表示にする", "非表示にする", "非表示にしました。");
  await admin.goto("/admin/reports?targetType=channel_comment");
  await expect(row).toHaveText("非表示");
  for (const page of [reporter, admin]) await page.context().close();
});
