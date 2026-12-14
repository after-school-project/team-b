import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  createAnswer, createProfileReportCase, createQuestions, removeProfileReportCase, removeQuestionReports, removeQuestions, reportCaseIdOf,
  userIdOf,
} from "./database";
import { canonicalOrigin, signIn } from "./session";

test.use({ trace: "off", screenshot: "off", video: "off" });

async function useCanonicalOrigin(page: Page, baseURL: string, path: string) {
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route(path, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    const response = await route.fetch({ headers: { ...await route.request().allHeaders(), origin } });
    await route.fulfill({ response });
  });
}

test("Issue #15 モバイル幅で通報の最終確認から案件対応・証拠閲覧まで操作できる", async ({ page, browser, baseURL }) => {
  const marker = `e2e-report-cases-${randomUUID()}`;
  const title = "通報フォームの検証用質問";
  const [questionId] = await createQuestions(marker, [{ title }]);
  const admin = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } });
  try {
    const answerId = await createAnswer(questionId, "poc_a001", "通報導線の検証用回答");
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, baseURL!, "poc_s002");
    await useCanonicalOrigin(page, baseURL!, "**/api/v1/reports");
    await page.goto(`/questions/${questionId}`);
    // 通報は投稿の「…」のメニューから開き、ダイアログを閉じると「…」へフォーカスを戻す。
    await expect(page.locator(`#response-${answerId}`).getByRole("button", { name: "回答を通報", includeHidden: true })).toHaveCount(1);
    const trigger = page.getByRole("button", { name: "質問のその他の操作" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "質問を通報" })).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    expect((await dialog.boundingBox())?.width).toBeLessThan(375);
    // 「必須」「任意」はラベルの末尾の札で示し、アクセシブルな名前にも含める。
    const reason = dialog.getByRole("combobox", { name: /^通報理由\s*必須$/ });
    await expect(reason).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "質問を通報" }).click();
    await expect(reason.locator("option")).toHaveCount(7);
    await reason.selectOption("other");
    const confirm = dialog.getByRole("button", { name: "送信前の確認へ" });
    const detail = dialog.getByRole("textbox", { name: /^詳細\s*必須$/ });
    await confirm.click();
    await expect(detail).toBeFocused();
    await expect(detail).toHaveAccessibleDescription(/その他を選ぶ場合は詳細を入力/);
    await detail.fill("あ".repeat(501));
    await confirm.click();
    await expect(detail).toHaveAccessibleDescription(/500文字以内で入力/);
    await detail.fill("通報受付の確認用です。");
    await confirm.click();
    await expect(dialog.getByRole("heading", { name: "通報内容の確認" })).toBeFocused();
    await expect(dialog.getByText(title, { exact: false })).toBeVisible();
    await dialog.getByRole("button", { name: "入力に戻る" }).click();
    await expect(detail).toHaveValue("通報受付の確認用です。");
    await confirm.click();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "入力に戻る" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("heading", { name: "通報を受け付けました" })).toBeFocused();
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await dialog.getByRole("button", { name: "閉じる" }).click();
    await expect(trigger).toBeFocused();

    // プロフィールとアカウントの通報も「…」のメニューにまとめ、閉じると「…」へフォーカスを戻す（docs/DESIGN.md §9.7）。
    await page.goto(`/users/${encodeURIComponent(await userIdOf("poc_a001"))}`);
    const profileMore = page.getByRole("button", { name: "あおいさんのその他の操作" });
    await profileMore.click();
    await expect(page.getByRole("button", { name: "プロフィールを通報" })).toBeVisible();
    await page.getByRole("button", { name: "アカウントを通報" }).click();
    await expect(dialog.getByRole("heading", { name: "アカウントを通報" })).toBeVisible();
    await expect(dialog).toContainText("あおい");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(profileMore).toBeFocused();
    await page.goto(`/users/${encodeURIComponent(await userIdOf("poc_school"))}`);
    await expect(page.getByRole("button", { name: /その他の操作/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /を通報/, includeHidden: true })).toHaveCount(0);

    await signIn(admin, baseURL!, "poc_school");
    await useCanonicalOrigin(admin, baseURL!, "**/api/v1/admin/report-cases/**");
    await useCanonicalOrigin(admin, baseURL!, "**/api/v1/admin/questions/**/visibility");
    await admin.goto("/");
    await admin.getByRole("button", { name: "メニュー", exact: true }).click();
    await admin.getByRole("link", { name: "管理エリア", exact: true }).click();
    await admin.getByRole("link", { name: "未対応の通報" }).click();
    await expect(admin.getByRole("heading", { name: "通報案件", exact: true })).toBeVisible();
    const status = admin.getByRole("combobox", { name: "対応状態" });
    await expect(status).toHaveValue("unhandled");
    await status.selectOption("all");
    await admin.getByRole("button", { name: "絞り込む" }).click();
    await expect(admin).toHaveURL(/[?&]status=all(?:&|$)/);
    await admin.getByRole("link", { name: `質問 · ${title}` }).click();
    await expect(admin.getByRole("heading", { name: "通報案件の詳細" })).toBeVisible();
    expect(await admin.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await expect(admin.getByText("通報受付の確認用です。", { exact: true })).toBeVisible();
    let patches = 0;
    admin.on("request", (request) => {
      if (request.method() === "PATCH" && new URL(request.url()).pathname.startsWith("/api/v1/admin/report-cases/")) patches++;
    });
    await admin.getByRole("button", { name: "状態・優先度を保存" }).click();
    await expect(admin.getByRole("status").filter({ hasText: "変更はありません。" })).toBeVisible();
    expect(patches).toBe(0);
    await admin.getByRole("link", { name: /取得日時.*の証拠/ }).click();
    const snapshot = admin.locator("#evidence-content");
    await expect(snapshot.getByRole("heading", { name: title })).toBeVisible();

    await admin.getByRole("button", { name: "質問を非表示にする" }).click();
    const operation = admin.getByRole("dialog");
    await operation.getByRole("textbox", { name: "本人向け理由" }).fill("案件からの措置を検証します。");
    await operation.getByRole("button", { name: "非表示にする", exact: true }).click();
    await expect(admin.getByText("投稿を非表示", { exact: true })).toBeVisible();

    await admin.getByRole("textbox", { name: "対応メモ" }).fill("案件対応の確認用メモ");
    await admin.getByRole("button", { name: "対応メモを追加" }).click();
    await expect(admin.getByText("案件対応の確認用メモ", { exact: true })).toBeVisible();
    await admin.getByRole("button", { name: "対応済みにする", exact: true }).click();
    await operation.getByRole("button", { name: "対応済みにする", exact: true }).click();
    await expect(admin.getByText("対応済みの案件です。履歴と証拠を確認できます。")).toBeVisible();
    await expect(admin.getByRole("button", { name: "対応メモを追加" })).toHaveCount(0);
  } finally {
    await admin.close();
    await removeQuestionReports(questionId);
    await removeQuestions(marker);
  }
});

test("Issue #16 通報案件からプロフィールを非表示にすると、案件の対応履歴と版番号が更新される", async ({ page, baseURL }) => {
  const userId = `e2e-report-profile-${randomUUID()}`;
  const caseId = await createProfileReportCase(userId);
  const caseApi = `/api/v1/admin/report-cases/${caseId}`;
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, baseURL!, "poc_school");
    await useCanonicalOrigin(page, baseURL!, "**/api/v1/admin/users/*/profile-hiding");
    const before = await page.request.get(caseApi);
    expect(before.ok()).toBe(true);
    const { data: { version } } = await before.json();

    await page.goto(`/admin/reports/${caseId}`);
    await page.getByRole("link", { name: "対象者の管理を開く" }).press("Enter");
    await page.getByRole("textbox", { name: /非表示の理由/ }).fill("プロフィールへの通報を確認しました。");
    await page.getByRole("button", { name: "プロフィールを非表示にする" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "プロフィールを非表示にしますか？" });
    await dialog.getByRole("button", { name: "非表示にする" }).press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "プロフィールを非表示にしました。" })).toBeFocused();
    await page.getByRole("link", { name: "通報案件へ" }).press("Enter");
    const history = page.getByRole("region", { name: /^対応履歴/ });
    await expect(history.getByText("プロフィールを非表示", { exact: true })).toHaveCount(1);

    const after = await page.request.get(caseApi);
    expect(after.ok()).toBe(true);
    expect(await after.json()).toMatchObject({ data: { version: version + 1 } });
  } finally {
    await removeProfileReportCase(userId);
  }
});

test("Issue #15 通報案件から対象者の管理へ進み、学校管理者が本人確認情報を照会できる", async ({ page, baseURL }) => {
  const userId = `e2e-report-identity-${randomUUID()}`;
  const caseId = await createProfileReportCase(userId);
  const identityPath = `/api/v1/admin/users/${encodeURIComponent(userId)}/identity`;
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, baseURL!, "poc_school");
    await page.goto(`/admin/reports/${caseId}`);
    await page.getByRole("link", { name: "対象者の管理を開く" }).press("Enter");
    await expect(page).toHaveURL(`/admin/users/${encodeURIComponent(userId)}?sourceCaseId=${caseId}`);

    // 並列実行で画面が操作を受け付ける（ハイドレーションが終わる）前に Enter を押すと何も起きない。
    // 押し直すのは照会の要求が送られるまでに限り、照会の結果（失敗の表示を含む）は再試行せずに確認する。
    const identityRegion = page.getByRole("region", { name: "本人確認情報" });
    const showIdentity = identityRegion.getByRole("button", { name: "本人確認情報を照会する" });
    let identityRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === identityPath) identityRequests++;
    });
    await expect(async () => {
      if (identityRequests === 0) {
        await showIdentity.focus();
        await page.keyboard.press("Enter");
      }
      await expect.poll(() => identityRequests, { timeout: 1000 }).toBeGreaterThan(0);
    }).toPass({ timeout: 10000 });
    await expect(identityRegion.getByText(`${userId}@example.invalid`)).toBeVisible();
    await expect(identityRegion.getByRole("alert")).toHaveCount(0);
    expect(identityRequests).toBe(1);
  } finally {
    await removeProfileReportCase(userId);
  }
});

test("Issue #15 削除済み対象の証拠パネル（AD-17）から対象者の管理へ進み、学校管理者が本人確認情報を照会できる", async ({ page, browser, baseURL }) => {
  const marker = `e2e-report-evidence-identity-${randomUUID()}`;
  const title = "削除済み証拠の検証用質問";
  const [questionId] = await createQuestions(marker, [{ title }]);
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  const authorId = await userIdOf("poc_s001");
  const identityPath = `/api/v1/admin/users/${encodeURIComponent(authorId)}/identity`;
  try {
    // 通報の受付（証拠の保全）と、投稿者本人による削除を実 API で行い、削除済み対象の案件を用意する。
    const steps = [
      { username: "poc_s002", path: "/api/v1/reports",
        data: { target: { type: "question", id: questionId }, reason: "spam", detail: "削除済み証拠の確認用です。", confirmed: true } },
      { username: "poc_s001", path: `/api/v1/questions/${questionId}/deletion`, data: { expectedVersion: 1, confirmed: true } },
    ];
    for (const { username, path, data } of steps) {
      const context = await browser.newContext({ baseURL });
      try {
        await signIn(await context.newPage(), baseURL!, username);
        const response = await context.request.post(path, { headers: { Origin: origin, "Idempotency-Key": randomUUID() }, data });
        expect(response.ok()).toBe(true);
      } finally {
        await context.close();
      }
    }
    const caseId = await reportCaseIdOf(questionId);

    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, baseURL!, "poc_school");
    await page.goto(`/admin/reports/${caseId}`);
    const overview = page.getByRole("region", { name: "案件概要" });
    await expect(overview.getByText("削除済み", { exact: true })).toBeVisible();
    await expect(overview.getByRole("link", { name: "対象を開く" })).toHaveCount(0);

    // 学校専用の証拠パネルで、削除済みの対象の保全済み証拠を開く。
    await page.getByRole("link", { name: /取得日時.*の証拠/ }).press("Enter");
    await expect(page).toHaveURL(/[?&]evidenceId=/);
    await expect(page.locator("#evidence-content").getByRole("heading", { name: title })).toBeVisible();

    // 証拠を開いた案件から対象者（投稿者）の管理へ進み、本人確認情報を照会する。
    await overview.getByRole("link", { name: "対象者の管理を開く" }).press("Enter");
    await expect(page).toHaveURL(`/admin/users/${encodeURIComponent(authorId)}?sourceCaseId=${caseId}`);
    // 並列実行で画面が操作を受け付ける（ハイドレーションが終わる）前に Enter を押すと何も起きない。
    // 押し直すのは照会の要求が送られるまでに限り、照会の結果（失敗の表示を含む）は再試行せずに確認する。
    const identityRegion = page.getByRole("region", { name: "本人確認情報" });
    const showIdentity = identityRegion.getByRole("button", { name: "本人確認情報を照会する" });
    let identityRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === identityPath) identityRequests++;
    });
    await expect(async () => {
      if (identityRequests === 0) {
        await showIdentity.focus();
        await page.keyboard.press("Enter");
      }
      await expect.poll(() => identityRequests, { timeout: 1000 }).toBeGreaterThan(0);
    }).toPass({ timeout: 10000 });
    await expect(identityRegion.getByText("poc_s001@example.invalid")).toBeVisible();
    await expect(identityRegion.getByRole("alert")).toHaveCount(0);
    expect(identityRequests).toBe(1);
  } finally {
    await removeQuestionReports(questionId);
    await removeQuestions(marker);
  }
});

test("停止中は通報画面に入れず、プロフィール非表示中は通報フォームを利用できる", async ({ page, browser, baseURL }) => {
  const profilePath = `/users/${encodeURIComponent(await userIdOf("poc_a001"))}`;
  await signIn(page, baseURL!, "poc_suspended");
  await page.goto(profilePath);
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("button", { name: /を通報/ })).toHaveCount(0);

  const hidden = await browser.newPage({ baseURL });
  try {
    await signIn(hidden, baseURL!, "poc_hidden");
    await hidden.goto(profilePath);
    await hidden.getByRole("button", { name: "あおいさんのその他の操作" }).click();
    await hidden.getByRole("button", { name: "プロフィールを通報" }).click();
    await expect(hidden.getByRole("dialog").getByRole("combobox", { name: /通報理由/ })).toBeFocused();
  } finally {
    await hidden.close();
  }
});
