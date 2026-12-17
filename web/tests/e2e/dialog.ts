import { expect, type Locator } from "@playwright/test";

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
