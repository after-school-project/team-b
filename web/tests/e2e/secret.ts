import { randomBytes } from "node:crypto";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { redact } from "./redact";

/**
 * パスワードと設定用リンクを扱うE2Eの共通処理。trace・screenshot・video を無効にしても、Playwright は次の3か所に値を残す。
 * - 操作名：`fill` に渡した値、`goto` に渡した URL、`getByText` などの検索条件 → 値は evaluate の引数だけで渡す
 * - 失敗の内容：`toHaveValue`・`toHaveURL`・`toBe` などの期待値と実際の値 → 一致したかどうかだけを検査する
 * - 失敗時のページの内容（error-context）：画面に出ている設定用リンクと入力値 → `test` のフィクスチャで残さない
 * これらの値を扱うテストファイルでは、`@playwright/test` ではなく、ここの `test` を使う。
 * 使い忘れに備え、手順の名前とエラーに残った値は redact-reporter.ts でも伏せる。
 */

export const test = base.extend<{ secretsOutOfReport: void }>({
  // page に依存させ、ページの内容が記録される（コンテキストを閉じる）前に後始末をする。
  secretsOutOfReport: [async ({ page }, use, testInfo) => {
    void page;
    await use();
    for (const error of testInfo.errors) {
      // 値があると、Playwright はページの内容を新しく記録しない。
      error.errorContext = "パスワードや設定用リンクを含み得るため、ページの内容は記録しません。";
      if (error.message) error.message = redact(error.message);
      if (error.stack) error.stack = redact(error.stack);
      if (error.value) error.value = redact(error.value);
    }
  }, { auto: true }],
});

/** 実行ごとに違うパスワード。形を変えるときは redact.ts の `secretPattern` もそろえる。 */
export const randomPassword = () => "kaze-" + randomBytes(10).toString("hex");

/** 入力欄の値を置き換える。`fill` と同じ入力イベントが起きる。 */
export async function fillSecret(field: Locator, value: string) {
  await expect(field).toBeEditable();
  const entered = await field.evaluate((element, text) => {
    const input = element as HTMLInputElement;
    input.focus();
    input.select();
    return document.execCommand("insertText", false, text) && input.value === text;
  }, value);
  if (!entered) throw new Error("値を入力できませんでした。");
}

/** 入力欄の値が一致するまで待つ。 */
export async function expectSecretValue(field: Locator, value: string) {
  await expect.poll(async () => await field.inputValue() === value, { message: "入力欄の値が一致する" }).toBe(true);
}

/** 設定用リンクを開いたタブの移動を待つ。`toHaveURL` は失敗時にURL全体を記録するため、パスだけを比べる。 */
export async function expectPath(page: Page, path: string) {
  await expect.poll(() => new URL(page.url()).pathname, { message: `${path} へ移動する` }).toBe(path);
}

/** 設定用リンクのパス（`/setup#…`）を取り出す。 */
export function setupPath(url: string): string {
  if (!/\/setup#[A-Za-z0-9_-]{43}$/.test(url)) throw new Error("設定用リンクの形が正しくありません。");
  return url.slice(url.indexOf("/setup#"));
}

/** 設定用リンクを開く。 */
export async function openSetupLink(page: Page, baseURL: string, path: string) {
  await page.evaluate((url) => { setTimeout(() => window.location.assign(url)); }, new URL(path, baseURL).href);
  await page.waitForFunction((hash) => window.location.pathname === "/setup" && window.location.hash === hash
    && document.readyState === "complete", path.slice(path.indexOf("#")));
}
