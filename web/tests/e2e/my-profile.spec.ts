import { expect, test, type Page } from "@playwright/test";
import { canonicalOrigin, signIn } from "./session";

/**
 * マイプロフィール（GE-02）を実セッションで確認する（#8 ①②）。準備手順は docs/development/quality-and-poc.md の
 * 「ホストでのE2E」を参照する。seed のパスワードを記録に残さないため、トレースなどを無効にする。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

/**
 * 本番ビルドは正規オリジン（HTTPS）からの更新だけを受け付ける。ローカルのHTTP実行では、ブラウザーが送る Origin を
 * 正規オリジンに置き換える（TLS終端の背後からの要求に相当。session.ts のサインインと同じ扱い）。
 * ブラウザーは Origin の書き換えを受け付けないため、Cookie を含む元の要求ヘッダーのまま Playwright から送り直し、
 * その応答をブラウザーへ返す。
 */
async function useCanonicalOrigin(page: Page, baseURL: string) {
  const origin = canonicalOrigin ?? new URL(baseURL).origin;
  await page.route("**/api/v1/me/profile", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const headers = { ...await route.request().allHeaders(), origin };
    await route.fulfill({ response: await route.fetch({ headers }) });
  });
}

test("未認証でマイプロフィールを開くと、戻り先付きでログイン画面に移る", async ({ page }) => {
  await page.goto("/me/profile");
  await expect(page).toHaveURL("/login?returnTo=%2Fme%2Fprofile");
});

/** 公開情報の表示から「編集する」で編集フォームを開く（docs/DESIGN.md §9.7）。 */
async function openEditor(page: Page) {
  await page.getByRole("button", { name: "編集する" }).click();
  await expect(page.getByRole("form", { name: "公開情報の編集" })).toBeVisible();
}

test("本人メニューからマイプロフィールを開き、公開状態・所属・任意項目と公開範囲を確認できる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_a001");
  await page.goto("/");
  await page.getByRole("button", { name: "マイメニュー" }).click();
  await page.getByRole("link", { name: "マイプロフィール" }).filter({ visible: true }).click();

  await expect(page).toHaveURL("/me/profile");
  await expect(page.getByRole("heading", { level: 1, name: "マイプロフィール" })).toBeVisible();
  await expect(page.getByText("公開中", { exact: true })).toBeVisible();
  await expect(page.getByText("卒業生", { exact: true })).toBeVisible();
  // 開いたときは公開情報の表示で、入力欄を出さない。
  await expect(page.getByRole("heading", { level: 2, name: "公開情報" })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  // 未入力の任意項目にも、保存されている公開範囲を示す。
  await expect(page.getByRole("region", { name: "公開情報" }).getByRole("definition").filter({ hasText: "未入力" }).first())
    .toContainText(/ログインした利用者に公開|自分だけ/);
  await openEditor(page);
  // 所属・学科・年度は表示だけで、入力欄にしない。
  await expect(page.getByRole("textbox", { name: /学科|入学年度|卒業年度/ })).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "関心分野の公開範囲" }).getByRole("radio", { name: "自分だけ" }))
    .toBeChecked();
});

test("キャンセルすると変更を捨てて表示に戻り、「編集する」へフォーカスを戻す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_a001");
  await page.goto("/me/profile");

  const shownName = page.getByRole("region", { name: "公開情報" }).getByRole("definition").first();
  const name = await shownName.textContent();
  await openEditor(page);
  const formTitle = page.getByRole("heading", { level: 2, name: "公開情報の編集" });
  await expect(formTitle).toBeFocused();
  // マウスで開いたときは、見出しにフォーカスの枠を出さない。
  await expect(formTitle).toHaveCSS("outline-style", "none");
  await page.getByRole("textbox", { name: /公開表示名/ }).fill("キャンセルする名前");
  await page.getByRole("button", { name: "キャンセル" }).click();

  await expect(page.getByRole("form", { name: "公開情報の編集" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "編集する" })).toBeFocused();
  await expect(shownName).toHaveText(name!);
  await openEditor(page);
  await expect(page.getByRole("textbox", { name: /公開表示名/ })).toHaveValue(name!);
});

test("キーボードだけで任意項目と公開範囲を変更して保存し、再読み込み後も保たれる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  await useCanonicalOrigin(page, baseURL!);
  await page.goto("/me/profile");

  // 「編集する」を押すと、フォームの見出しへフォーカスが移る。
  await page.getByRole("button", { name: "編集する" }).focus();
  await page.keyboard.press("Enter");
  const formTitle = page.getByRole("heading", { level: 2, name: "公開情報の編集" });
  await expect(formTitle).toBeFocused();
  // キーボードで開いたときは、見出しにフォーカスの枠を出す（docs/DESIGN.md §13）。
  await expect(formTitle).toHaveCSS("outline-style", "solid");

  const occupation = `E2E確認 ${Date.now()}`;
  const input = page.getByRole("textbox", { name: "職種の内容" });
  await input.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(occupation);
  await page.keyboard.press("Tab"); // 文字数の案内を経て、公開範囲の選択へ
  await page.getByRole("radiogroup", { name: "職種の公開範囲" }).getByRole("radio", { name: "ログインした利用者に公開" }).focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "保存する" }).focus();
  await page.keyboard.press("Enter");

  // 保存すると表示に戻って結果を表示し、「編集する」へフォーカスを戻す。
  await expect(page.getByRole("status").filter({ hasText: "プロフィールを保存しました。" })).toBeVisible();
  await expect(page.getByRole("button", { name: "編集する" })).toBeFocused();
  const shown = page.getByRole("region", { name: "公開情報" });
  await expect(shown.getByText(occupation, { exact: true })).toBeVisible();
  await page.reload();
  await expect(shown.getByText(occupation, { exact: true })).toBeVisible();
  await openEditor(page);
  await expect(page.getByRole("textbox", { name: "職種の内容" })).toHaveValue(occupation);
  await expect(page.getByRole("radiogroup", { name: "職種の公開範囲" }).getByRole("radio", { name: "ログインした利用者に公開" }))
    .toBeChecked();
});

test("保存の応答を読めなかった場合は、同じ再送キーで送り直して保存を確認し、次の保存も競合しない", async ({ page, baseURL }) => {
  // 並行して保存するほかのテストと版番号が競合しないよう、このテストだけで使う利用者にする。
  await signIn(page, baseURL!, "poc_a_mgr");
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  const keys: string[] = [];
  let truncateNext = true;
  await page.route("**/api/v1/me/profile", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const headers = await route.request().allHeaders();
    keys.push(headers["idempotency-key"]);
    const response = await route.fetch({ headers: { ...headers, origin } });
    if (truncateNext) {
      // サーバーでは保存が確定し200を返したが、本文が途中で途切れた状態を再現する。
      truncateNext = false;
      return route.fulfill({ status: response.status(), contentType: "application/json", body: "{\"data\":" });
    }
    await route.fulfill({ response });
  });
  await page.goto("/me/profile");
  await openEditor(page);

  const form = page.getByRole("form", { name: "公開情報の編集" });
  const input = page.getByRole("textbox", { name: "職種の内容" });
  const save = page.getByRole("button", { name: "保存する" });
  await input.fill(`途切れた応答 ${Date.now()}`);
  await save.click();
  await expect(form.getByRole("alert")).toContainText("保存できたか確認できませんでした。");

  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "プロフィールを保存しました。" })).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);

  // 確定した版番号を受け取っているため、続けて保存しても409にならない。
  await openEditor(page);
  await input.fill(`続けて保存 ${Date.now()}`);
  await save.click();
  await expect.poll(() => keys.length).toBe(3);
  expect(keys[2]).not.toBe(keys[0]);
  await expect(page.getByRole("status").filter({ hasText: "プロフィールを保存しました。" })).toBeVisible();
  // 保存に成功すると表示に戻る（409 などの案内を出したフォームが残らない）。
  await expect(form).toHaveCount(0);
});

test("保存できたか確認できないままキャンセルすると、最新の内容を取得し、確定し得る送信が残る間は編集を終えない", async ({ page, baseURL }) => {
  // 並行して保存するほかのテストと版番号が競合しないよう、このテストだけで保存する利用者にする。
  await signIn(page, baseURL!, "poc_s001");
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  type Mode = "pass" | "truncate" | "drop";
  let nextPatch: Mode = "pass";
  let failNextGet = false;
  const keys: string[] = [];
  let dropped: { headers: Record<string, string>; body: string } | null = null;
  await page.route("**/api/v1/me/profile", async (route) => {
    const request = route.request();
    if (request.method() === "GET" && failNextGet) {
      failNextGet = false;
      return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
    }
    if (request.method() !== "PATCH") return route.continue();
    const headers: Record<string, string> = { ...await request.allHeaders(), origin };
    keys.push(headers["idempotency-key"]);
    const mode = nextPatch;
    nextPatch = "pass";
    if (mode === "drop") {
      // 通信が先に切れ、サーバーにはまだ届いていない（処理中）状態を再現する。届くのはあとで送る。
      const pick = ["content-type", "idempotency-key", "origin", "cookie"] as const;
      dropped = { headers: Object.fromEntries(pick.filter((name) => headers[name]).map((name) => [name, headers[name]])), body: request.postData() ?? "" };
      return route.abort("connectionreset");
    }
    const response = await route.fetch({ headers });
    if (mode === "truncate") {
      // サーバーでは保存が確定し200を返したが、本文が途中で途切れた状態を再現する。
      return route.fulfill({ status: response.status(), contentType: "application/json", body: "{\"data\":" });
    }
    await route.fulfill({ response });
  });
  await page.goto("/me/profile");

  const form = page.getByRole("form", { name: "公開情報の編集" });
  const shown = page.getByRole("region", { name: "公開情報" });
  const input = page.getByRole("textbox", { name: "職種の内容" });
  const save = page.getByRole("button", { name: "保存する" });
  const cancel = page.getByRole("button", { name: "キャンセル" });
  const saved = page.getByRole("status").filter({ hasText: "プロフィールを保存しました。" });

  // ① 保存は確定したが応答を読めず、別の内容で保存し直すと 409 になる。
  await openEditor(page);
  const committed = `確定した職種 ${Date.now()}`;
  nextPatch = "truncate";
  await input.fill(committed);
  await save.click();
  await expect(form.getByRole("alert")).toContainText("保存できたか確認できませんでした。");
  await input.fill(`競合する職種 ${Date.now()}`);
  await save.click();
  await expect(form.getByRole("alert")).toContainText("内容が更新されています。");

  // 409 のあとのキャンセルも最新の内容を取得する。取得できなければ、編集フォームのまま読み込み直す導線を出す。
  failNextGet = true;
  await cancel.click();
  await expect(form.getByRole("alert")).toContainText("保存されている内容を確認できませんでした。");
  await expect(form.getByRole("button", { name: "最新の内容を読み込む" })).toBeVisible();
  // 取得できれば、サーバーで確定していた内容を表示に戻す（保存前の値を表示しない）。
  await cancel.click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "保存されている最新の内容を表示しています。" })).toBeVisible();
  await expect(page.getByRole("button", { name: "編集する" })).toBeFocused();
  await expect(shown.getByText(committed, { exact: true })).toBeVisible();

  // ② 保存がまだ確定していない間にキャンセルすると、取得した版は送ったときのままなので、編集を終えない。
  await openEditor(page);
  await expect(input).toHaveValue(committed);
  const late = `あとで確定する職種 ${Date.now()}`;
  nextPatch = "drop";
  await input.fill(late);
  await save.click();
  await expect(form.getByRole("alert")).toContainText("保存できたか確認できませんでした。");
  await cancel.click();
  await expect(form.getByRole("alert")).toContainText("保存の結果をまだ確認できないため、編集を終えられません。");
  await expect(form).toBeVisible();

  // その後、サーバーで保存が確定する。同じ内容で「保存する」を押すと、同じ再送キーで確定した結果を受け取る。
  const response = await page.request.patch("/api/v1/me/profile", { headers: dropped!.headers, data: dropped!.body });
  expect(response.status()).toBe(200);
  await save.click();
  await expect(saved).toBeVisible();
  expect(keys.at(-1)).toBe(keys.at(-2));
  await expect(shown.getByText(late, { exact: true })).toBeVisible();

  // 確定した版番号を受け取っているため、続けて保存しても409にならない。
  await openEditor(page);
  const next = `続けて保存した職種 ${Date.now()}`;
  await input.fill(next);
  await save.click();
  await expect(saved).toBeVisible();
  await expect(shown.getByText(next, { exact: true })).toBeVisible();

  // ③ 内容 A（保存は確定したが応答を読めない）と内容 B（結果を確認できない）が続いても、A に戻して保存すると、
  // A の再送キーで確定済みの結果を受け取る（B のキーで上書きされず、409 にならない）。
  await openEditor(page);
  const first = `内容A ${Date.now()}`;
  nextPatch = "truncate";
  await input.fill(first);
  await save.click();
  await expect(form.getByRole("alert")).toContainText("保存できたか確認できませんでした。");
  const firstKey = keys.at(-1);
  nextPatch = "drop";
  await input.fill(`内容B ${Date.now()}`);
  await save.click();
  await expect.poll(() => keys.length).toBeGreaterThan(keys.indexOf(firstKey!) + 1);
  await expect(form.getByRole("alert")).toContainText("保存できたか確認できませんでした。");
  expect(keys.at(-1)).not.toBe(firstKey);
  await input.fill(first);
  await save.click();
  await expect(saved).toBeVisible();
  expect(keys.at(-1)).toBe(firstKey);
  await expect(shown.getByText(first, { exact: true })).toBeVisible();
});

test("入力エラーは項目の近くに表示し、入力した内容を保つ", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  await useCanonicalOrigin(page, baseURL!);
  await page.goto("/me/profile");
  await openEditor(page);

  const name = page.getByRole("textbox", { name: /公開表示名/ });
  await name.fill("あ".repeat(51));
  await page.getByRole("button", { name: "保存する" }).click();
  // Next.js のページ遷移の読み上げ（role="alert"）と区別するため、フォーム内のエラーを確認する。
  await expect(page.getByRole("form", { name: "公開情報の編集" }).getByRole("alert")).toContainText("入力内容を確認してください。");
  await expect(page.getByText("公開表示名は50文字以内で入力してください。")).toBeVisible();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveValue("あ".repeat(51));
});

test("非表示中の利用者には、非表示の案内と再公開申請の審査状況を表示する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_hidden");
  await page.goto("/me/profile");
  await expect(page.getByText("非表示", { exact: true })).toBeVisible();
  await expect(page.getByText("審査中の申請", { exact: true })).toBeVisible();
  await expect(page.getByText("承認待ち", { exact: true })).toBeVisible();
  await expect(page.getByText("審査中も内容を修正できます。保存すると、審査する内容が最新の内容に変わります。")).toBeVisible();
  // 審査中の申請を、前回の審査結果として表示しない。
  await expect(page.getByText("前回の審査結果")).toHaveCount(0);
});

test("モバイル幅でも横スクロールなしで、すべての項目と保存ボタンを使える", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_a001");
  await page.goto("/me/profile");

  await expect(page.getByRole("heading", { level: 1, name: "マイプロフィール" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await openEditor(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(0);
  for (const label of ["自己紹介の内容", "職種の内容", "関心分野の内容"]) {
    await expect(page.getByRole("textbox", { name: label })).toBeVisible();
  }
  const save = page.getByRole("button", { name: "保存する" });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport();
  const box = await save.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});
