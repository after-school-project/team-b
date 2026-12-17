import { expect, type Locator, type Page } from "@playwright/test";

/**
 * ボタンを Enter で押してダイアログを開く。画面が操作を受け付ける（ハイドレーションが終わる）前に押しても何も起きないため、
 * 開くまで押し直す。
 */
export async function openWithEnter(button: Locator, dialog: Locator) {
  await expect(async () => {
    if (!await dialog.isVisible()) await button.press("Enter", { timeout: 1000 });
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
}

/** これ以降に入力欄へフォーカスが移った瞬間の、エラーの関連付けを記録する。 */
export async function recordFieldFocus(page: Page) {
  await page.evaluate(() => {
    const records: { invalid: string | null; description: string }[] = [];
    Object.assign(window, { fieldFocusRecords: records });
    document.addEventListener("focusin", ({ target }) => {
      if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement
        || target instanceof HTMLTextAreaElement)) return;
      const ids = target.getAttribute("aria-describedby")?.split(" ") ?? [];
      records.push({
        invalid: target.getAttribute("aria-invalid"),
        description: ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" "),
      });
    });
  });
}

/** 最後に入力欄へフォーカスが移った瞬間に、エラーが欄に関連付けられていたことを確かめる（後から付いても読み上げられない）。 */
export async function expectErrorAtFocus(page: Page, message: string) {
  const last = await page.evaluate(() =>
    (window as unknown as { fieldFocusRecords: { invalid: string | null; description: string }[] }).fieldFocusRecords.at(-1));
  expect(last?.invalid).toBe("true");
  expect(last?.description).toContain(message);
}
