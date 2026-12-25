import type { Page } from "@playwright/test";

/** `main` のフォームが動き始めたか。React が、受け持った要素に `__reactProps` で始まるキーを付けることで判定する。 */
function formStarted() {
  const button = document.querySelector("main form button[type=submit]");
  return button !== null && Object.keys(button).some((key) => key.startsWith("__reactProps"));
}

/** `main` のフォームが動き始めるまで待つ。 */
export const waitForForm = (page: Page) => page.waitForFunction(formStarted);

/**
 * スクリプトの配信を止め、画面が動き始める（ハイドレーション）前の状態を保つ。`goto`・`reload` の前に呼び、
 * 読み込みの完了を待たないよう、`waitUntil: "commit"` を付けて開く。
 * 返す処理を呼ぶと、配信を始めて、フォームが動き始めるまで待つ。
 */
export async function holdScripts(page: Page) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/_next\/static\/.+\.js/, async (route) => {
    await released;
    await route.fallback();
  });

  return async () => {
    if (await page.evaluate(formStarted)) throw new Error("スクリプトを配信する前に、画面が動き始めています。");
    release();
    await waitForForm(page);
  };
}
