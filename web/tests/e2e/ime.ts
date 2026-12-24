import type { Page } from "@playwright/test";

/**
 * フォーカスのある欄で日本語入力の変換を始め、変換中の文字（未確定）を入れる。返す処理を呼ぶと、変換中の文字を `text` に置き換えて確定する。
 * 変換中の状態は `keyboard.type` では作れないため、Chromium の開発者向けの操作（CDP）を使う。OS の日本語入力そのものは動かさない。
 */
export async function composeText(page: Page, composing: string) {
  const session = await page.context().newCDPSession(page);
  await session.send("Input.imeSetComposition", { text: composing, selectionStart: composing.length, selectionEnd: composing.length });
  return async (text: string) => {
    await session.send("Input.insertText", { text });
    await session.detach();
  };
}
