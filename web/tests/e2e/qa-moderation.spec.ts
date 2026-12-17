import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createAnswer, createQuestions, removeQuestions } from "./database";
import { expectErrorAtFocus, recordFieldFocus } from "./dialog";
import { canonicalOrigin, signIn } from "./session";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("Issue #10 モバイルの Q&A 詳細で質問と回答を非表示・復元し、閲覧権限を反映する", async ({ page, browser, baseURL }) => {
  const marker = `e2e-qa-moderation-${randomUUID()}`;
  const title = "管理操作を確認する質問";
  const answer = "管理操作を確認する回答の本文";
  const [questionId] = await createQuestions(marker, [{ title }]);
  const visitor = await browser.newContext({ baseURL });
  try {
    // 非表示・復元の通知は回答者に届く。notifications.spec.ts が poc_a001 宛ての未読件数を数えるため、別の卒業生を回答者にする。
    const answerId = await createAnswer(questionId, "poc_a_mgr", answer);
    const origin = canonicalOrigin ?? new URL(baseURL!).origin;
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, baseURL!, "poc_school");
    await page.route("**/api/v1/admin/**/visibility", async (route) => {
      const response = await route.fetch({ headers: { ...await route.request().allHeaders(), origin } });
      await route.fulfill({ response });
    });
    await page.goto(`/questions/${questionId}`);

    // 非表示・復元は質問の「…」のメニューから開き、ダイアログを閉じると「…」へフォーカスを戻す。
    const questionMenu = page.getByRole("button", { name: "質問のその他の操作" });
    const hideQuestion = page.getByRole("button", { name: "質問を非表示にする" });
    await questionMenu.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(hideQuestion).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    const reason = dialog.getByRole("textbox", { name: "本人向け理由" });
    await expect(reason).toBeFocused();
    const box = await dialog.boundingBox();
    expect(box?.width).toBeLessThan(375);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(questionMenu).toBeFocused();
    await page.keyboard.press("Enter");
    await hideQuestion.click();
    await recordFieldFocus(page);
    await dialog.getByRole("button", { name: "非表示にする", exact: true }).click();
    await expect(reason).toBeFocused();
    await expectErrorAtFocus(page, "本人向け理由を入力してください。");
    await expect(reason).toHaveAccessibleDescription(/本人向け理由を入力してください/);
    await reason.fill("投稿者に伝える非表示の理由");
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "キャンセル" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const restoreQuestion = page.getByRole("button", { name: "質問を復元する", includeHidden: true });
    await expect(restoreQuestion).toHaveCount(1);
    await expect(questionMenu).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: "非表示にしました。" })).toBeVisible();
    await expect(page.getByText("この質問には新しい回答・コメントを投稿できません。")).toBeVisible();

    const publicPage = await visitor.newPage();
    await signIn(publicPage, baseURL!, "poc_s002");
    await publicPage.goto(`/questions/${questionId}`);
    await expect(publicPage.getByRole("heading", { name: title })).toHaveCount(0);
    await expect(publicPage.getByText("この質問は現在表示できません。")).toBeVisible();
    await expect(publicPage.getByText(answer, { exact: true })).toBeVisible();
    await expect(publicPage.getByRole("button", { name: /非表示にする|復元する/, includeHidden: true })).toHaveCount(0);

    const answerCard = page.locator(`#response-${answerId}`);
    const answerMenu = answerCard.getByRole("button", { name: /のその他の操作$/ });
    await answerMenu.click();
    await answerCard.getByRole("button", { name: "回答を非表示にする" }).click();
    await dialog.getByRole("textbox", { name: "本人向け理由" }).fill("回答の内容を確認するため");
    await dialog.getByRole("button", { name: "非表示にする", exact: true }).click();
    const restoreAnswer = answerCard.getByRole("button", { name: "回答を復元する", includeHidden: true });
    await expect(restoreAnswer).toHaveCount(1);
    await expect(answerMenu).toBeFocused();
    await expect(answerCard.getByText("非表示", { exact: true })).toBeVisible();
    await publicPage.reload();
    await expect(publicPage.getByText(answer, { exact: true })).toHaveCount(0);
    await expect(publicPage.getByText("この回答は現在表示できません。")).toBeVisible();

    await answerMenu.click();
    await restoreAnswer.click();
    await expect(dialog.getByRole("textbox", { name: "復元理由" })).toBeEmpty();
    await dialog.getByRole("button", { name: "復元する", exact: true }).click();
    await expect(answerCard.getByRole("button", { name: "回答を非表示にする", includeHidden: true })).toHaveCount(1);
    await questionMenu.click();
    await restoreQuestion.click();
    await dialog.getByRole("button", { name: "復元する", exact: true }).click();
    await expect(page.getByRole("button", { name: "質問を非表示にする", includeHidden: true })).toHaveCount(1);
    await publicPage.reload();
    await expect(publicPage.getByRole("heading", { name: title })).toBeVisible();
    await expect(publicPage.getByText(answer, { exact: true })).toBeVisible();
  } finally {
    await visitor.close();
    await removeQuestions(marker);
  }
});
