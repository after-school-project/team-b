import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createTemporaryUser, latestAuditLogIdOf, removeTemporaryUser, userIdOf } from "./database";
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
    const search = page.getByRole("searchbox", { name: "公開表示名・ユーザーID" });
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

    const publicField = page.getByRole("textbox", { name: /本人向け理由/ });
    const internalField = page.getByRole("textbox", { name: /内部理由/ });
    const suspendButton = page.getByRole("button", { name: "アカウントを停止する", exact: true });
    await suspendButton.focus();
    await page.keyboard.press("Enter");
    await expect(publicField).toBeFocused();
    await expect(publicField).toHaveAttribute("aria-invalid", "true");
    await publicField.fill("モバイルで停止を確認します。");
    await internalField.fill("モバイル検証用の内部理由です。");
    await suspendButton.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "キャンセル" })).toBeFocused();
    expect((await dialog.boundingBox())?.width).toBeLessThan(375);
    await page.keyboard.press("Escape");
    await expect(suspendButton).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "アカウントを停止しました。" })).toBeFocused();
    await expect(page.getByText("停止中", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    await publicField.fill("モバイルで停止の解除を確認します。");
    await internalField.fill("モバイル検証用の解除の内部理由です。");
    const resume = "アカウントの停止を解除する";
    await page.getByRole("button", { name: resume, exact: true }).press("Enter");
    await dialog.getByRole("button", { name: resume, exact: true }).click();
    await expect(page.getByText("利用中", { exact: true })).toBeVisible();
    // 一覧は新しい順で絞り込みがなく、並行するテスト（graduation.spec.ts など）の操作で対象の行が先頭ページから外れ得る。
    // 一覧からの移動は先頭の行で確認し、停止の詳細は監査ログのIDで開く。
    await page.goto("/admin/audit-logs");
    await page.getByRole("region", { name: /操作履歴/ }).getByRole("link").first().press("Enter");
    await expect(page.getByRole("heading", { name: "操作の詳細" })).toBeVisible();
    await page.goto(`/admin/audit-logs?logId=${await latestAuditLogIdOf(userId, "account.suspended")}`);
    await expect(page.getByRole("heading", { name: "操作の詳細" })).toBeVisible();
    await expect(page.getByText("モバイルで停止を確認します。")).toBeVisible();
    await expect(page.getByText("モバイル検証用の内部理由です。")).toHaveCount(0);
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
  await expect(page.getByRole("heading", { name: "ユーザー管理" })).toBeVisible();
  await expect(page.getByRole("button", { name: "本人確認情報を照会する" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "アカウントを停止する" })).toHaveCount(0);
});
