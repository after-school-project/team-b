import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createTemporaryUser, latestAuditLogIdOf, removeTemporaryUser, userIdOf } from "./database";
import { expectErrorAtFocus, openWithEnter, recordFieldFocus } from "./dialog";
import { canonicalOrigin, signIn } from "./session";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("Issue #16 モバイルで利用者検索から停止・解除・監査ログまでキーボードで操作できる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_school");
  // 停止中はログインできなくなるため、ほかのテストがログインに使う seed の利用者ではなく、一時的な利用者を停止する。
  const userId = `e2e-user-admin-${randomUUID()}`;
  await createTemporaryUser(userId, "停止確認用の利用者");
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  await page.route("**/api/v1/admin/users/*/suspension", async (route) => {
    const response = await route.fetch({ headers: { ...await route.request().allHeaders(), origin } });
    await route.fulfill({ response });
  });

  try {
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "管理エリア", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "未対応の通報" })).toHaveAttribute("href", "/admin/reports");
    await page.getByRole("link", { name: "ユーザー管理", exact: true }).click();
    const search = page.getByRole("searchbox", { name: "キーワード" });
    await search.fill(userId);
    await search.press("Enter");
    const user = page.locator(`a[href="/admin/users/${encodeURIComponent(userId)}"]`);
    await user.focus();
    await page.keyboard.press("Enter");

    // 並列実行で画面が操作を受け付ける（ハイドレーションが終わる）前に Enter を押すと何も起きない。
    // 押し直すのは照会の要求が送られるまでに限り、照会の結果（失敗の表示を含む）は再試行せずに確認する。
    const identityRegion = page.getByRole("region", { name: "本人確認情報" });
    const showIdentity = identityRegion.getByRole("button", { name: "本人確認情報を照会する" });
    let identityRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === `/api/v1/admin/users/${encodeURIComponent(userId)}/identity`) identityRequests++;
    });
    await expect(async () => {
      if (identityRequests === 0) {
        await showIdentity.focus();
        await page.keyboard.press("Enter");
      }
      await expect.poll(() => identityRequests, { timeout: 1000 }).toBeGreaterThan(0);
    }).toPass({ timeout: 10000 });
    await expect(page.getByText("認証用メール", { exact: true })).toBeVisible();
    await expect(identityRegion.getByRole("alert")).toHaveCount(0);
    expect(identityRequests).toBe(1);
    await page.getByRole("button", { name: "本人確認情報を閉じる" }).click();
    await expect(page.getByText("認証用メール", { exact: true })).toHaveCount(0);

    const summary = page.getByRole("region", { name: "利用者の情報" });
    const suspendButton = page.getByRole("region", { name: "利用者の管理" }).getByRole("button", { name: "アカウントを停止する", exact: true });
    const dialog = page.getByRole("dialog");
    const publicField = dialog.getByRole("textbox", { name: /本人向け理由/ });
    const internalField = dialog.getByRole("textbox", { name: /内部理由/ });
    await suspendButton.focus();
    await page.keyboard.press("Enter");
    // 最初のフォーカスは見出し。理由が空のまま確定しても閉じず、最初の誤りの欄へ移す。
    const title = dialog.getByRole("heading", { name: "アカウントを停止する" });
    await expect(title).toBeFocused();
    expect((await dialog.boundingBox())?.width).toBeLessThan(375);
    // 見出しから、2つの理由・キャンセル・確定の順に進む。
    const toConfirm = async () => {
      for (let presses = 0; presses < 4; presses++) await page.keyboard.press("Tab");
      await expect(dialog.getByRole("button", { name: "アカウントを停止する" })).toBeFocused();
    };
    await toConfirm();
    await recordFieldFocus(page);
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(publicField).toBeFocused();
    await expectErrorAtFocus(page, "本人向け理由を入力してください。");
    await expect(publicField).toHaveAttribute("aria-invalid", "true");
    await publicField.fill("モバイルで停止を確認します。");
    await internalField.fill("モバイル検証用の内部理由です。");
    // 確定せずに閉じると元のボタンへ戻り、開き直すと入力した理由が残っている。
    await page.keyboard.press("Escape");
    await expect(suspendButton).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(publicField).toHaveValue("モバイルで停止を確認します。");
    await expect(title).toBeFocused();
    await toConfirm();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "アカウントを停止しました。" })).toBeFocused();
    await expect(summary.getByText("停止中", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    const resume = "アカウントの停止を解除する";
    await page.getByRole("button", { name: resume, exact: true }).press("Enter");
    await publicField.fill("モバイルで停止の解除を確認します。");
    await internalField.fill("モバイル検証用の解除の内部理由です。");
    await dialog.getByRole("button", { name: resume, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "アカウントの停止を解除しました。" })).toBeFocused();
    await expect(summary.getByText("利用中", { exact: true })).toBeVisible();
    // 一覧は新しい順で絞り込みがなく、並行するテスト（graduation.spec.ts など）の操作で対象の行が先頭ページから外れ得る。
    // 一覧からの移動は先頭の行で確認し、停止の詳細は監査ログのIDで開く。
    await page.goto("/admin/audit-logs");
    await page.getByRole("region", { name: /操作履歴/ }).getByRole("link").first().press("Enter");
    await expect(page).toHaveURL(/\/admin\/audit-logs\?logId=[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page.getByRole("heading", { name: "操作の詳細" })).toBeVisible();
    await page.getByRole("link", { name: "監査ログへ" }).press("Enter");
    await expect(page).toHaveURL("/admin/audit-logs");
    await expect(page.getByRole("region", { name: /操作履歴/ })).toBeVisible();
    await page.goto(`/admin/audit-logs?logId=${await latestAuditLogIdOf(userId, "account.suspended")}`);
    await expect(page.getByRole("heading", { name: "操作の詳細" })).toBeVisible();
    await expect(page.getByText("モバイルで停止を確認します。")).toBeVisible();
    await expect(page.getByText("モバイル検証用の内部理由です。")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.goto(`/admin/audit-logs?logId=${randomUUID()}`);
    await expect(page.getByText("この操作履歴は表示できません。")).toBeVisible();
  } finally {
    await removeTemporaryUser(userId);
  }
});

test("アプリ管理者の管理ホームと対象者詳細には学校専用の操作を表示しない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s_mgr");
  await page.goto("/admin");
  await expect(page.getByRole("link", { name: "ユーザー管理" })).toBeVisible();
  await expect(page.getByRole("link", { name: "監査ログ" })).toHaveCount(0);
  await page.goto("/admin/audit-logs");
  await expect(page.getByRole("heading", { name: "操作履歴" })).toHaveCount(0);
  await page.goto(`/admin/users/${encodeURIComponent(await userIdOf("poc_a_mgr"))}`);
  await expect(page.getByRole("heading", { name: "利用者の管理" })).toBeVisible();
  await expect(page.getByRole("button", { name: "本人確認情報を照会する" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "アカウントを停止する" })).toHaveCount(0);
});

test("利用者一覧の絞り込みと「条件をクリア」で、結果の見出しへフォーカスを移す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s_mgr");
  await page.goto("/admin/users");
  const search = page.getByRole("search", { name: "利用者の検索" });
  const results = page.getByRole("heading", { name: /^利用者 \d+件$/ });
  await expect(search.getByRole("link", { name: "条件をクリア" })).toHaveCount(0);
  // 画面が操作を受け付ける前の送信は通常の GET になり、フォーカスを移さない。検索フォームが動き出すまで待つ。
  await page.waitForFunction(() => Object.keys(document.querySelector("main form")!).some((key) => key.startsWith("__reactProps")));
  await search.getByText("絞り込み", { exact: true }).click();
  await search.getByRole("radio", { name: "学校職員" }).check();
  await search.getByRole("button", { name: "適用" }).click();
  await expect(page).toHaveURL(/[?&]baseRole=staff(&|$)/);
  await expect(results).toBeFocused();
  await expect(search.getByText("学校職員・すべてのアカウント・すべての管理権限")).toBeVisible();

  await search.getByRole("link", { name: "条件をクリア" }).click();
  await expect(page).toHaveURL("/admin/users");
  await expect(results).toBeFocused();
  await expect(search.getByText("すべての所属・すべてのアカウント・すべての管理権限")).toBeVisible();

  await page.goto("/admin/users?baseRole=unknown");
  await expect(page.getByRole("alert").filter({ hasText: "検索条件またはページを確認してください。" })).toBeVisible();
  await page.getByRole("link", { name: "条件を解除する" }).click();
  await expect(page).toHaveURL("/admin/users");
});

test("ほかの画面で先に更新された利用者の停止は確定せず、ダイアログの中で競合を案内して読み直せる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_school");
  const userId = `e2e-user-admin-${randomUUID()}`;
  await createTemporaryUser(userId, "競合確認用の利用者");
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  await page.context().route("**/api/v1/admin/users/*/suspension", async (route) => {
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });

  try {
    const other = await page.context().newPage();
    const suspend = "アカウントを停止する";
    for (const target of [page, other]) {
      await target.goto(`/admin/users/${encodeURIComponent(userId)}`);
      const dialog = target.getByRole("dialog", { name: suspend });
      await openWithEnter(target.getByRole("button", { name: suspend, exact: true }), dialog);
      await dialog.getByRole("textbox", { name: /本人向け理由/ }).fill("競合の確認");
      await dialog.getByRole("textbox", { name: /内部理由/ }).fill("競合の確認の内部理由");
    }
    await other.getByRole("dialog").getByRole("button", { name: suspend }).click();
    await expect(other.getByRole("status").filter({ hasText: "アカウントを停止しました。" })).toBeFocused();

    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: suspend }).click();
    const alert = dialog.getByRole("alert").filter({ hasText: "内容が更新されています。最新の内容を確認してください。" });
    await expect(alert).toBeFocused();
    await expect(dialog.getByRole("textbox", { name: /本人向け理由/ })).toHaveValue("競合の確認");
    await alert.getByRole("button", { name: "最新の内容を読み込む" }).click();
    await expect(page.getByRole("button", { name: "アカウントの停止を解除する", exact: true })).toBeVisible();
  } finally {
    await removeTemporaryUser(userId);
  }
});

for (const [width, height] of [[375, 667], [320, 568]] as const) {
  test(`低い画面（${width}×${height}）でも、操作のダイアログを開いた直後に操作の名前と対象が見える`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, baseURL!, "poc_school");
    await page.goto(`/admin/users/${encodeURIComponent(await userIdOf("poc_s002"))}`);
    for (const name of ["アカウントを停止する", "アプリ管理者権限を付与する", "プロフィールを非表示にする"]) {
      const dialog = page.getByRole("dialog", { name });
      await openWithEnter(page.getByRole("button", { name, exact: true }), dialog);
      await expect(dialog.getByRole("heading", { name })).toBeFocused();
      await expect(dialog.getByRole("heading", { name })).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByText("対象：みなと")).toBeInViewport({ ratio: 1 });
      // 確定せずに閉じる。
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  });
}
