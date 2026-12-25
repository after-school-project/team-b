import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { expectErrorAnnouncedOnEnter, expectErrorAtFocus, recordFieldFocus } from "./dialog";
import { holdScripts, waitForForm } from "./hydration";
import { composeText } from "./ime";
import { canonicalOrigin, signIn } from "./session";

test.use({ trace: "off", screenshot: "off", video: "off" });

async function signInForNotices(page: Page, baseURL: string, user: string) {
  await signIn(page, baseURL, user);
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route(/\/api\/v1\/(notices|me\/notice-requests)(\/|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const headers = { ...await route.request().allHeaders(), origin };
    await route.fulfill({ response: await route.fetch({ headers }) });
  });
}

// 「申請履歴へ」は、申請履歴を横に並べない幅（960px未満。docs/DESIGN.md §9.11）だけに表示する。
for (const width of [768, 959]) {
  test(`幅${width}pxで「申請履歴へ」を開いても、移動先の見出しが固定ヘッダーに隠れない`, async ({ page, baseURL }) => {
    await signIn(page, baseURL!, "poc_a001");
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/me/notices?state=pending&sort=updated_desc");
    await page.getByRole("link", { name: /卒業生とのキャリア相談/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "卒業生とのキャリア相談" })).toBeVisible();

    await page.getByRole("link", { name: "申請履歴へ" }).press("Enter");
    await expect(page).toHaveURL(/#notice-history$/);
    await expect.poll(() => page.evaluate(() => {
      const header = document.querySelector("header")!.getBoundingClientRect();
      const target = document.getElementById("notice-history")!.getBoundingClientRect();
      return target.top >= header.bottom;
    })).toBe(true);
  });
}

test("本人一覧から詳細へ移り、審査中の申請だけに取り下げ操作を表示する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_a001");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/me/notices?state=pending&sort=updated_desc");
  await expect(page.getByRole("heading", { level: 1, name: "自分のお知らせ" })).toBeVisible();
  await page.getByRole("link", { name: /卒業生とのキャリア相談/ }).click();

  await expect(page.getByRole("heading", { level: 1, name: "卒業生とのキャリア相談" })).toBeVisible();
  await expect(page.getByRole("form", { name: "自分のお知らせの絞り込み" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole("link", { name: "申請履歴へ" }).click();
  await expect(page).toHaveURL(/#notice-history$/);
  await page.getByRole("link", { name: /新規申請.*承認済み/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "新規申請" })).toBeVisible();
  await expect(page.getByRole("button", { name: "申請を取り下げる" })).toHaveCount(0);

  await page.getByRole("link", { name: "お知らせ詳細へ" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "卒業生とのキャリア相談" })).toBeVisible();
  const pending = page.getByRole("link", { name: /編集申請.*審査中/ });
  await pending.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "編集申請" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "卒業生とのキャリア相談（詳細追記）" })).toBeVisible();
  await expect(page.getByRole("button", { name: "申請を取り下げる" })).toBeVisible();
  await page.getByRole("link", { name: "お知らせ詳細へ" }).click();
  await page.getByRole("link", { name: "自分のお知らせへ" }).click();
  await expect(page).toHaveURL("/me/notices?state=pending&sort=updated_desc");
});

test("卒業生の新規投稿から申請詳細を開き、対象の内容を確認してから取り下げられる", async ({ page, baseURL }) => {
  await signInForNotices(page, baseURL!, "poc_a001");
  const title = "新規お知らせ " + randomUUID();

  await page.goto("/notices/new");
  await page.getByRole("textbox", { name: "タイトル" }).fill(title);
  await page.getByRole("textbox", { name: "本文" }).fill("申請内容を確認するためのお知らせです。");
  await page.getByRole("button", { name: "審査に提出する" }).click();
  await expect(page).toHaveURL(/\/me\/notices\?notice=[\da-f-]+&request=[\da-f-]+$/);
  await expect(page.getByRole("heading", { level: 1, name: "新規申請" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();

  await page.getByRole("button", { name: "申請を取り下げる" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(title)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "キャンセル" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "申請を取り下げる" }).click();
  await dialog.getByRole("button", { name: "取り下げる", exact: true }).click();
  await expect(page.getByText("取り下げ済み", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "申請を取り下げる" })).toHaveCount(0);
});

test("文字数の誤りがあるときは、エラーを関連付けてから最初の誤りの欄へフォーカスを移す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_a001");
  await page.goto("/notices/new");
  const title = page.getByRole("textbox", { name: "タイトル" });
  const body = page.getByRole("textbox", { name: "本文" });
  const submit = page.getByRole("button", { name: "審査に提出する" });
  await title.fill("あ".repeat(101));
  await body.fill("本文");
  await recordFieldFocus(page);
  await submit.click();
  await expect(title).toBeFocused();
  await expectErrorAtFocus(page, "タイトルは100文字以内で入力してください。");
  // 欄へ移したフォーカスで説明が読み上げられるため、案内には重ねて入れない。
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("入力内容を確認してください。");
  await expectErrorAnnouncedOnEnter(page, title, "タイトルは100文字以内で入力してください。");
  await title.fill("文字数を確認するお知らせ");
  await body.fill("あ".repeat(10001));
  await submit.click();
  await expect(body).toBeFocused();
  await expectErrorAtFocus(page, "本文は10,000文字以内で入力してください。");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("入力内容を確認してください。");
});

test("学校職員の即時公開編集から公開詳細を開く", async ({ page, baseURL }) => {
  // admin-profiles.spec.ts が並行して poc_staff のプロフィールを非表示にするため、状態を変えない学校職員（学校管理者）で投稿する。
  await signInForNotices(page, baseURL!, "poc_school");
  const title = "職員のお知らせ " + randomUUID();

  await page.goto("/notices/new");
  await page.getByRole("textbox", { name: "タイトル" }).fill(title);
  await page.getByRole("textbox", { name: "本文" }).fill("すぐに公開されるお知らせです。");
  await page.getByRole("button", { name: "公開する", exact: true }).click();
  await expect(page).toHaveURL(/\/notices\/[\da-f-]+$/);
  const publicPath = new URL(page.url()).pathname;
  const id = publicPath.split("/").at(-1)!;

  await page.goto(`/me/notices/${id}/edit`);
  await page.getByRole("textbox", { name: "タイトル" }).fill(title + " 更新");
  await page.getByRole("button", { name: "公開する", exact: true }).click();
  await expect(page).toHaveURL(publicPath);
  await expect(page.getByRole("heading", { level: 1, name: title + " 更新" })).toBeVisible();
});

test("作成・編集の画面が動き始める前に入力した値を保ち、続きをキーボードで入力して公開できる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signInForNotices(page, baseURL!, "poc_school");
  const marker = "早い入力 " + randomUUID();
  const title = page.getByRole("textbox", { name: "タイトル" });
  const body = page.getByRole("textbox", { name: "本文" });
  const publish = page.getByRole("button", { name: "公開する", exact: true });

  const startCreate = await holdScripts(page);
  await page.goto("/notices/new", { waitUntil: "commit" });
  await title.pressSequentially(marker);
  await page.keyboard.press("Tab");
  await expect(body).toBeFocused();
  await page.keyboard.type("最初の");
  await startCreate();
  await expect(body).toBeFocused();
  await page.keyboard.type("本文");
  await expect(title).toHaveValue(marker);
  await expect(body).toHaveValue("最初の本文");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await publish.press("Enter");
  await expect(page).toHaveURL(/\/notices\/[\da-f-]+$/);
  await expect(page.getByRole("heading", { level: 1, name: marker })).toBeVisible();
  await expect(page.getByText("最初の本文", { exact: true })).toBeVisible();
  const publicPath = new URL(page.url()).pathname;

  // 編集画面では、書き換えた本文とカーソルの位置を保ち、触れていないタイトルは変えない。
  const startEdit = await holdScripts(page);
  await page.goto(`/me/notices/${publicPath.split("/").at(-1)}/edit`, { waitUntil: "commit" });
  await expect(body).toHaveValue("最初の本文");
  await body.focus();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("更新：");
  await startEdit();
  await expect(body).toBeFocused();
  await page.keyboard.type("学校の");
  await expect(body).toHaveValue("更新：学校の最初の本文");
  await expect(title).toHaveValue(marker);
  await publish.press("Enter");
  await expect(page).toHaveURL(publicPath);
  await expect(page.getByRole("heading", { level: 1, name: marker })).toBeVisible();
  await expect(page.getByText("更新：学校の最初の本文", { exact: true })).toBeVisible();
});

test("ブラウザーの「戻る」で編集画面に戻ったときは最新の本文を表示し、保存しても古い本文に戻さない", async ({ page, baseURL }) => {
  await signInForNotices(page, baseURL!, "poc_school");
  const marker = "戻る操作 " + randomUUID();
  const title = page.getByRole("textbox", { name: "タイトル" });
  const body = page.getByRole("textbox", { name: "本文" });
  const publish = page.getByRole("button", { name: "公開する", exact: true });
  await page.goto("/notices/new");
  await title.fill(marker);
  await body.fill("古い本文");
  await publish.click();
  await expect(page).toHaveURL(/\/notices\/[\da-f-]+$/);
  const publicPath = new URL(page.url()).pathname;
  const editPath = `/me/notices/${publicPath.split("/").at(-1)}/edit`;

  await page.goto(editPath);
  await waitForForm(page);
  // 編集画面を離れている間に、同じお知らせを更新する。
  await page.goto(publicPath);
  await page.goto(editPath);
  await waitForForm(page);
  await body.fill("新しい本文");
  await publish.click();
  await expect(page).toHaveURL(publicPath);

  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(editPath);
  await waitForForm(page);
  await expect(body).toHaveValue("新しい本文");
  await title.fill(marker + " 更新");
  await publish.click();
  await expect(page).toHaveURL(publicPath);
  await expect(page.getByRole("heading", { level: 1, name: marker + " 更新" })).toBeVisible();
  await expect(page.getByText("新しい本文", { exact: true })).toBeVisible();
});

/** 本文が「元の本文」のお知らせを作り、動き始める前の編集画面を開いて、本文の先頭へカーソルを移す。返す処理を呼ぶと動き始める。 */
async function openEarlyEdit(page: Page, baseURL: string) {
  await signInForNotices(page, baseURL, "poc_school");
  await page.goto("/notices/new");
  const body = page.getByRole("textbox", { name: "本文" });
  await page.getByRole("textbox", { name: "タイトル" }).fill("カーソルの確認 " + randomUUID());
  await body.fill("元の本文");
  await page.getByRole("button", { name: "公開する", exact: true }).click();
  await expect(page).toHaveURL(/\/notices\/[\da-f-]+$/);

  const startScripts = await holdScripts(page);
  await page.goto(`/me/notices/${new URL(page.url()).pathname.split("/").at(-1)}/edit`, { waitUntil: "commit" });
  await expect(body).toHaveValue("元の本文");
  await body.focus();
  await page.keyboard.press("Control+Home");
  return { body, startScripts };
}

test("日本語の変換中に編集画面が動き始めても、変換を続けられ、入力が重複しない", async ({ page, baseURL }) => {
  const { body, startScripts } = await openEarlyEdit(page, baseURL!);
  const commit = await composeText(page, "へん");
  await startScripts();
  await commit("変");
  await expect(body).toHaveValue("変元の本文");
});

test("編集画面が動き始める前に別の欄へ移っても、本文へ戻ると続きから入力できる", async ({ page, baseURL }) => {
  const { body, startScripts } = await openEarlyEdit(page, baseURL!);
  await page.keyboard.type("前");
  await page.keyboard.press("Tab");
  await expect(body).not.toBeFocused();
  await startScripts();
  await page.keyboard.press("Shift+Tab");
  await expect(body).toBeFocused();
  await page.keyboard.type("半");
  await expect(body).toHaveValue("前半元の本文");
});

test("編集画面が動き始めても、右から左へ選択した向きを保つ", async ({ page, baseURL }) => {
  const { body, startScripts } = await openEarlyEdit(page, baseURL!);
  await page.keyboard.type("前半");
  await page.keyboard.press("Shift+ArrowLeft");
  await startScripts();
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.type("新しい");
  await expect(body).toHaveValue("新しい元の本文");
});

test("管理者がモバイル幅で申請詳細を開き、キーボードで承認・強制非表示・復元できる", async ({ browser, page, baseURL }) => {
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  const title = "審査するお知らせ " + randomUUID();
  const applicant = await browser.newContext({ baseURL });
  try {
    const applicantPage = await applicant.newPage();
    // notifications.spec.ts は poc_a001 宛ての未読件数を検証するため、審査結果は別の卒業生が受け取る。
    await signIn(applicantPage, baseURL!, "poc_a_mgr");
    const response = await applicant.request.post("/api/v1/notices", {
      headers: { Origin: origin, "Idempotency-Key": randomUUID() },
      data: { title, body: "公開前のお知らせ本文。", categoryCode: "general" },
    });
    expect(response.status()).toBe(201);
  } finally {
    await applicant.close();
  }

  await signIn(page, baseURL!, "poc_school");
  await page.route("**/api/v1/admin/**", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/notices");
  await page.getByRole("link", { name: "お知らせの審査・公開管理" }).press("Enter");
  // 絞り込みは既定の条件（承認待ち・すべて）では閉じている。適用すると結果の見出しへ移る。
  const filters = page.locator("summary", { hasText: "絞り込み" });
  await expect(filters).toContainText("承認待ち・すべての申請種別");
  await filters.press("Enter");
  await page.getByRole("radio", { name: "新規申請" }).check();
  await page.getByRole("button", { name: "適用" }).press("Enter");
  await expect(page).toHaveURL(/\/admin\/notices\?(?=.*kind=new)/);
  await expect(page.getByRole("heading", { level: 2, name: /^承認待ちの申請 \d+件$/ })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole("link", { name: title }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "新規申請" })).toBeVisible();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("公開前のお知らせ本文。")).toBeVisible();
  const rejectionReason = page.getByRole("textbox", { name: /却下の理由/ });
  await expect(rejectionReason).toHaveValue("");
  await expect(rejectionReason).toHaveAccessibleDescription(/却下した場合に限り、入力した理由を本人に通知します。/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.getByRole("button", { name: "承認する" }).press("Enter");
  await expect(page.getByText("お知らせの申請を承認しました。")).toBeFocused();
  await page.getByRole("link", { name: "公開管理の詳細へ" }).press("Enter");
  await expect(page.getByText("公開中", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "強制非表示にする" }).press("Enter");
  await expect(page.getByText("お知らせを強制非表示にしました。")).toBeFocused();
  await expect(page.getByText("強制非表示", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "公開状態に戻す" }).press("Enter");
  await expect(page.getByText("お知らせを公開状態に戻しました。")).toBeFocused();
  await expect(page.getByText("公開中", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "公開管理一覧へ" }).press("Enter");
  await expect(page).toHaveURL("/admin/notices?view=publication");
  await expect(page.getByRole("heading", { level: 2, name: /^お知らせ \d+件$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
});

test("AC-07 キーワードで検索して結果の見出しへフォーカスを移し、条件を保ったままページを送る", async ({ page, baseURL }) => {
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  const marker = randomUUID().slice(0, 8);
  // 学校職員の投稿はすぐに公開される。並行するテストの状態を変えない学校管理者で投稿する。
  await signIn(page, baseURL!, "poc_school");
  for (let index = 0; index < 21; index += 1) {
    const response = await page.request.post("/api/v1/notices", {
      headers: { Origin: origin, "Idempotency-Key": randomUUID() },
      data: { title: `ページ送り${marker} ${String(index).padStart(2, "0")}`, body: "ページ送りの確認用。", categoryCode: "general" },
    });
    expect(response.status()).toBe(201);
  }

  await page.goto("/notices");
  const results = page.getByRole("heading", { level: 2, name: /^(お知らせ|検索結果) \d+件$/ });
  const keyword = page.getByRole("searchbox", { name: "キーワード" });
  await keyword.fill(marker);
  await keyword.press("Enter");
  await expect(page).toHaveURL(`/notices?q=${marker}`);
  await expect(results).toHaveText("検索結果 21件");
  await expect(results).toBeFocused();

  const pager = page.getByRole("navigation", { name: "お知らせ一覧のページ" });
  const rows = page.getByRole("main").getByRole("heading", { level: 3 });
  await expect(rows).toHaveCount(20);
  await expect(pager).toContainText("全21件中 1〜20件目");
  await pager.getByRole("link", { name: /^次へ/ }).press("Enter");
  await expect(page).toHaveURL(new RegExp(`/notices\\?q=${marker}&cursor=[^&]+&page=2$`));
  await expect(rows).toHaveCount(1);
  await expect(results).toBeFocused();
  await expect(pager).toContainText("全21件中 21〜21件目");

  // ページ送りを入れる前の URL（cursor だけ）は、何ページ目か分からない位置として、取得した続きを表示する。
  const cursor = new URL(page.url()).searchParams.get("cursor")!;
  await page.goto(`/notices?${new URLSearchParams({ q: marker, cursor })}`);
  await expect(rows).toHaveCount(1);
  await expect(pager).toContainText("全21件のうち、続きの1件");
  await expect(pager).not.toContainText("一覧が変わった");
  await expect(pager.getByRole("link", { name: "最初のページへ" })).toHaveAttribute("href", `/notices?q=${marker}`);
  await page.goBack();

  // 詳細の「お知らせ一覧へ」で、同じ条件・ページへ戻る。
  const listUrl = page.url();
  await rows.first().getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(`ページ送り${marker}`) })).toBeVisible();
  await page.getByRole("link", { name: "お知らせ一覧へ" }).click();
  await expect(page).toHaveURL(listUrl);
  await pager.getByRole("link", { name: /^前へ/ }).click();
  await expect(page).toHaveURL(`/notices?q=${marker}`);
  await expect(results).toBeFocused();

  // キーワードが長すぎるときは、結果を出さずにキーワードの欄へフォーカスを移す。
  await keyword.fill("あ".repeat(101));
  await keyword.press("Enter");
  await expect(keyword).toBeFocused();
  await expect(keyword).toHaveAccessibleDescription(/キーワードは前後空白を除いて1〜100文字で入力してください。/);
  await expect(results).toHaveCount(0);
  await page.getByRole("link", { name: "条件をクリア" }).click();
  await expect(page).toHaveURL("/notices");
  await expect(results).toBeFocused();
});

test("AC-08 自分のお知らせの削除を最終確認のダイアログで確定し、閉じたときは元のボタンへフォーカスを戻す", async ({ page, baseURL }) => {
  await signInForNotices(page, baseURL!, "poc_school");
  const title = "削除するお知らせ " + randomUUID();
  await page.goto("/notices/new");
  await page.getByRole("textbox", { name: "タイトル" }).fill(title);
  await page.getByRole("textbox", { name: "本文" }).fill("削除を確認するためのお知らせです。");
  await page.getByRole("button", { name: "公開する", exact: true }).click();
  await expect(page).toHaveURL(/\/notices\/[\da-f-]+$/);
  const id = new URL(page.url()).pathname.split("/").at(-1)!;

  await page.goto(`/me/notices?notice=${id}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  const remove = page.getByRole("button", { name: "お知らせを削除" });
  await remove.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "お知らせを削除" });
  await expect(dialog.getByText(title)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "キャンセル" })).toBeFocused();

  // Esc と同じ cancel を起こし、遅れて届く close を待たず、フォーカスが戻った瞬間に開き直す。
  await remove.evaluate((trigger: HTMLButtonElement) => new Promise<void>((resolve) => {
    const openedDialog = document.querySelector<HTMLDialogElement>("dialog:modal")!;
    trigger.addEventListener("focus", () => {
      trigger.click();
      resolve();
    }, { once: true });
    openedDialog.requestClose();
  }));
  await expect(dialog.getByRole("button", { name: "キャンセル" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();

  await remove.press("Enter");
  await dialog.getByRole("button", { name: "削除する", exact: true }).click();
  await expect(page.getByText("削除済み", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "お知らせを削除" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "本文" })).toBeFocused();
});
