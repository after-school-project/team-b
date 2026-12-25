import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createQuestions, removeQuestions } from "./database";
import { expectErrorAnnouncedOnEnter, expectErrorAtFocus, recordFieldFocus } from "./dialog";
import { holdScripts, waitForForm } from "./hydration";
import { composeText } from "./ime";
import { canonicalOrigin, signIn } from "./session";

/**
 * Q&A一覧・検索（QA-01）と質問の詳細（QA-02）を実セッションで確認する（#9 ①③）。
 * 準備手順は docs/development/quality-and-poc.md の「ホストでのE2E」を参照する。seed のパスワードを記録に残さないため、
 * トレースなどを無効にする。
 *
 * ほかのテストと並行しても件数が変わらないよう、このファイルで作る質問は、テストごとに異なる目印で検索する。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

const seedTitle = "チーム開発で最初に揃えておくとよいことは？";
const count = (page: Page) => page.getByRole("heading", { level: 2, name: /^質問 \d+件$/ });
const search = (page: Page) => page.getByRole("search", { name: "質問の検索条件" });
/** 絞り込みの選択肢のグループ。折りたたみが閉じている間も選択の状態を確かめられるよう、隠れた要素も含める。 */
const group = (page: Page, name: "カテゴリー" | "解決状態") => search(page).getByRole("group", { name, includeHidden: true });
/**
 * 絞り込みを開く（条件を適用していない間は折りたたまれている）。サーバーの描画では開いており、条件がなければ
 * ハイドレーションの後に閉じるため、読み込みが落ち着いてから開閉を確かめる。
 */
async function openFilters(page: Page) {
  const details = search(page).locator("details");
  await page.waitForLoadState("networkidle");
  if (await details.getAttribute("open") === null) await search(page).locator("summary").click();
  await expect(details).toHaveAttribute("open", "");
}
/** ピル型の選択肢を選ぶ（透明なラジオボタンを選択肢の枠全体に重ねているため、ラジオボタンを操作する）。 */
const choose = (page: Page, name: "カテゴリー" | "解決状態", label: string) =>
  group(page, name).getByRole("radio", { name: label, exact: true }).check();
/** 一覧の行（題名の見出し）。 */
const rows = (page: Page) => page.getByRole("main").getByRole("heading", { level: 3 });
/** 質問の「…」メニューから操作を選ぶ。 */
async function questionMenu(page: Page) {
  await page.getByRole("button", { name: "質問のその他の操作" }).click();
}

let marker: string;
test.beforeEach(() => {
  marker = `e2e-question-${randomUUID()}`;
});
test.afterEach(() => removeQuestions(marker));

test("AC-03・AC-04 モバイルで質問を投稿・編集し、競合時に入力を保持する", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_s001");
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  await page.context().route(/\/api\/v1\/questions(?:\/[^/?]+)?$/, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });
  try {
    await page.goto("/questions?category=learning");
    const entry = page.getByRole("link", { name: "質問を投稿" });
    await entry.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "質問の新規作成" })).toBeVisible();
    await page.getByRole("link", { name: "キャンセル" }).click();
    await expect(page).toHaveURL("/questions?category=learning");
    await entry.click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(0);

    await page.getByRole("textbox", { name: "タイトル" }).fill("新規質問");
    await page.keyboard.press("Tab");
    const category = page.getByRole("combobox", { name: "カテゴリー" });
    await expect(category).toBeFocused();
    await category.selectOption("learning");
    await page.keyboard.press("Tab");
    const body = page.getByRole("textbox", { name: "本文" });
    await expect(body).toBeFocused();
    await body.fill("<div>HTML</div>");
    await page.getByRole("button", { name: "投稿する" }).click();
    await expect(body).toHaveAccessibleDescription(/HTMLのタグは使えません/);
    await body.fill(["**質問本文** 👨‍👩‍👧", "2行目  ", "3行目\\", "4行目", "", marker].join("\n"));
    await page.getByRole("button", { name: "投稿する" }).click();
    await expect(page.getByRole("heading", { name: "新規質問" })).toBeVisible();
    await expect(page.getByText("質問本文", { exact: true })).toBeVisible();
    const paragraph = page.locator("article p").filter({ hasText: "👨‍👩‍👧" });
    await expect(paragraph.locator("br")).toHaveCount(3);
    await expect.poll(() => paragraph.innerText()).toBe("質問本文 👨‍👩‍👧\n2行目\n3行目\n4行目");
    await questionMenu(page);
    await page.getByRole("link", { name: "質問を編集" }).click();
    await expect(page.getByRole("heading", { name: "質問の編集" })).toBeVisible();
    const title = page.getByRole("textbox", { name: "タイトル" });
    await expect(title).toHaveValue("新規質問");
    await expect(category).toHaveValue("learning");

    const otherTab = await page.context().newPage();
    try {
      await otherTab.goto(page.url());
      await otherTab.getByRole("textbox", { name: "タイトル" }).fill("先に保存した質問");
      await otherTab.getByRole("textbox", { name: "本文" }).fill(`先に保存した本文\n\n${marker}`);
      await otherTab.getByRole("button", { name: "保存する" }).click();
      await expect(otherTab.getByRole("heading", { name: "先に保存した質問" })).toBeVisible();
    } finally {
      await otherTab.close();
    }
    await title.fill("保存前の入力");
    await body.fill("保存前の本文");
    await page.getByRole("button", { name: "保存する" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("質問が更新されています");
    await expect(title).toHaveValue("保存前の入力");
    await expect(body).toHaveValue("保存前の本文");
    await page.getByRole("button", { name: "最新の内容を読み込む" }).click();
    await expect(title).toHaveValue("先に保存した質問");
    await expect(body).toHaveValue(`先に保存した本文\n\n${marker}`);
  } finally {
    await removeQuestions(marker, "poc_s001");
  }
});

test("編集画面が動き始める前に書き換えた値とカーソルの位置を保ち、続きをキーボードで入力して保存できる", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const [id] = await createQuestions(marker, [{ title: "早い編集", body: "元の本文" }]);
  await signIn(page, baseURL!, "poc_s001");
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  await page.route(/\/api\/v1\/questions\/[^/?]+$/, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });
  const startScripts = await holdScripts(page);
  await page.goto(`/questions/${id}/edit`, { waitUntil: "commit" });
  const title = page.getByRole("textbox", { name: /タイトル/ });
  const category = page.getByRole("combobox", { name: /カテゴリー/ });
  const body = page.getByRole("textbox", { name: /本文/ });
  const original = `元の本文\n\n${marker}`;
  await expect(body).toHaveValue(original);
  await title.fill("早い編集（更新）");
  await category.selectOption("career");
  await body.focus();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("変更した");

  await startScripts();
  await expect(body).toBeFocused();
  await page.keyboard.type("、");
  await expect(body).toHaveValue(`変更した、${original}`);
  // 入力の誤りで描画し直した後も、書き換えた値が残る。
  await title.fill("");
  await title.press("Enter");
  await expect(page.getByText("入力内容を確認してください。")).toBeVisible();
  await expect(category).toHaveValue("career");
  await expect(body).toHaveValue(`変更した、${original}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await title.fill("早い編集（更新）");
  await title.press("Enter");
  await expect(page).toHaveURL(`/questions/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "早い編集（更新）" })).toBeVisible();
  await expect(page.getByText("変更した、元の本文")).toBeVisible();
});

test("日本語の変換中に編集画面が動き始めても、変換を続けられ、入力が重複しない", async ({ page, baseURL }) => {
  const [id] = await createQuestions(marker, [{ title: "変換中の編集", body: "元の本文" }]);
  await signIn(page, baseURL!, "poc_s001");
  const startScripts = await holdScripts(page);
  await page.goto(`/questions/${id}/edit`, { waitUntil: "commit" });
  const body = page.getByRole("textbox", { name: /本文/ });
  await body.focus();
  await page.keyboard.press("Control+Home");
  const commit = await composeText(page, "へん");
  await startScripts();
  await commit("変");
  await expect(body).toHaveValue(`変元の本文\n\n${marker}`);
});

test("ブラウザーの「戻る」で編集画面に戻ったときは最新の内容を表示し、保存しても古い内容に戻さない", async ({ page, baseURL }) => {
  const [id] = await createQuestions(marker, [{ title: "戻る前の題名", body: "古い本文" }]);
  await signIn(page, baseURL!, "poc_s001");
  const origin = canonicalOrigin ?? new URL(baseURL!).origin;
  await page.route(/\/api\/v1\/questions\/[^/?]+$/, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...await route.request().allHeaders(), origin } }) });
  });
  const title = page.getByRole("textbox", { name: /タイトル/ });
  const category = page.getByRole("combobox", { name: /カテゴリー/ });
  const body = page.getByRole("textbox", { name: /本文/ });
  const save = page.getByRole("button", { name: "保存する" });
  const latest = `新しい本文\n\n${marker}`;

  await page.goto(`/questions/${id}/edit`);
  await waitForForm(page);
  await title.fill("保存しなかった題名");
  // 編集画面を離れている間に、同じ質問を更新する。
  await page.goto(`/questions/${id}`);
  await page.goto(`/questions/${id}/edit`);
  await waitForForm(page);
  await category.selectOption("career");
  await body.fill(latest);
  await save.click();
  await expect(page).toHaveURL(`/questions/${id}`);

  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(`/questions/${id}/edit`);
  await waitForForm(page);
  await expect(body).toHaveValue(latest);
  await expect(category).toHaveValue("career");
  await expect(title).toHaveValue("戻る前の題名");
  await title.fill("戻った後の題名");
  await save.click();
  await expect(page.getByRole("heading", { level: 1, name: "戻った後の題名" })).toBeVisible();
  await expect(page.getByText("新しい本文")).toBeVisible();
});

test("入力の誤りがあるときは、エラーを関連付けてから最初の誤りの欄へフォーカスを移す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/questions/new");
  const title = page.getByRole("textbox", { name: "タイトル" });
  const category = page.getByRole("combobox", { name: "カテゴリー" });
  const submit = page.getByRole("button", { name: "投稿する" });
  await recordFieldFocus(page);
  await submit.click();
  await expect(title).toBeFocused();
  await expectErrorAtFocus(page, "タイトルは100文字以内で入力してください。");
  // 欄へ移したフォーカスで説明が読み上げられるため、案内には重ねて入れない。
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("入力内容を確認してください。");
  await expectErrorAnnouncedOnEnter(page, title, "タイトルは100文字以内で入力してください。");
  // 前の送信で付いた誤りが残らないよう、読み込み直してから次の欄を確かめる。
  await page.reload();
  await title.fill("入力の誤りを確認する質問");
  await recordFieldFocus(page);
  await submit.click();
  await expect(category).toBeFocused();
  await expectErrorAtFocus(page, "カテゴリーを選んでください。");
});

test("API が項目の誤りを返したときは、送信中に無効にしていた欄でも、その欄へフォーカスを移す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.route(/\/api\/v1\/questions$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({ status: 422, json: {
      error: { code: "VALIDATION_FAILED", message: "入力内容を確認してください。", fields: [{ path: "categoryCode", message: "カテゴリーを選んでください。" }] },
      meta: {},
    } });
  });
  await page.goto("/questions/new");
  await page.getByRole("textbox", { name: "タイトル" }).fill("APIが拒否する質問");
  const category = page.getByRole("combobox", { name: "カテゴリー" });
  await category.selectOption("learning");
  await page.getByRole("textbox", { name: "本文" }).fill(`本文\n\n${marker}`);
  await page.getByRole("button", { name: "投稿する" }).click();
  await expect(category).toBeEnabled();
  await expect(category).toBeFocused();
  await expect(category).toHaveAccessibleDescription(/カテゴリーを選んでください。/);
});

test("API がタイトルの誤りを返し、フォーカスがタイトルに残るときは、具体的なエラーを案内で伝える", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  const message = "このタイトルは使えません。";
  await page.route(/\/api\/v1\/questions$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({ status: 422, json: {
      error: { code: "VALIDATION_FAILED", message: "入力内容を確認してください。", fields: [{ path: "title", message }] },
      meta: {},
    } });
  });
  await page.goto("/questions/new");
  const title = page.getByRole("textbox", { name: "タイトル" });
  await title.fill("APIが拒否する質問");
  await page.getByRole("combobox", { name: "カテゴリー" }).selectOption("learning");
  await page.getByRole("textbox", { name: "本文" }).fill(`本文\n\n${marker}`);
  await expectErrorAnnouncedOnEnter(page, title, message);
});

test("検索の操作が縦に並ぶ幅でも、「検索する」と「条件をクリア」の押せる範囲は重ならない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  // 幅320pxでは折り返して、Q&A一覧の幅960px以上では左の列で縦に並ぶ。
  for (const [path, width] of [["/questions", 320], ["/questions", 1280], ["/alumni", 320], ["/events", 320]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${path}?q=e2e-no-match`);
    const clear = page.getByText("条件をクリア", { exact: true });
    await clear.scrollIntoViewIfNeeded();
    const submit = page.getByRole("button", { name: "検索する" });
    const [upper, lower] = [(await submit.boundingBox())!, (await clear.boundingBox())!];
    expect(lower.y, `${path} ${width}px は縦に並ぶ`).toBeGreaterThanOrEqual(upper.y + upper.height);
    const x = lower.x + lower.width / 2;
    const hits = (element: Element, points: number[][]) => points.map(([px, py]) => document.elementFromPoint(px, py) === element);
    expect(await submit.evaluate(hits, [[x, upper.y + upper.height - 1]]), `${path} ${width}px の検索の下端`).toEqual([true]);
    const middle = lower.y + lower.height / 2;
    expect(await clear.evaluate(hits, [[x, middle - 21], [x, middle + 21]]), `${path} ${width}px のクリア`).toEqual([true, true]);
  }
});

test("高さの低いウィンドウでは検索条件を固定せず、Tab で進んだ操作部品を表示領域に入れる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto("/questions");
  await openFilters(page);
  const position = () => search(page).evaluate((element) => getComputedStyle(element).position);
  await expect.poll(position).toBe("static");
  await group(page, "解決状態").getByRole("radio", { name: "すべて" }).focus();
  await page.keyboard.press("Tab");
  const submit = page.getByRole("button", { name: "検索する" });
  await expect(submit).toBeFocused();
  await expect(submit).toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "条件をクリア" })).toBeInViewport();
  // 検索条件が表示領域に収まる高さでは、左の列に固定する。
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect.poll(position).toBe("sticky");
});

test("AC-03 他人の編集画面とプロフィール非表示中の新規投稿を制限する", async ({ page, baseURL }) => {
  const [id] = await createQuestions(marker, [{ title: "他の利用者の質問" }]);
  await signIn(page, baseURL!, "poc_hidden");
  await page.goto("/questions");
  await expect(page.getByRole("link", { name: "質問を投稿" })).toHaveCount(0);
  await page.goto("/questions/new");
  await expect(page.getByText("プロフィールが非表示の間は、質問を投稿できません。")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "タイトル" })).toHaveCount(0);
  await page.goto(`/questions/${id}`);
  // 「…」のメニューの項目は閉じている間も描画しているため、隠れた要素も含めて数える。
  await expect(page.getByRole("link", { name: "質問を編集", includeHidden: true })).toHaveCount(0);
  expect((await page.goto(`/questions/${id}/edit`))?.status()).toBe(404);
});

test("AC-01 共通ナビから一覧を開き、キーボードだけで検索して質問を開ける", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "Q&A" });
  await nav.click();
  await expect(page).toHaveURL("/questions");
  await expect(page.getByRole("heading", { level: 1, name: "Q&A" })).toBeVisible();
  await expect(nav).toHaveAttribute("aria-current", "page");

  await page.getByRole("textbox", { name: "キーワード" }).focus();
  await page.keyboard.type("チーム開発");
  await page.keyboard.press("Tab");
  // 絞り込みは折りたたまれている。Enter で開き、ピル型の選択肢（ラジオボタン）へ Tab で移る。
  await expect(search(page).locator("summary")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(group(page, "カテゴリー").getByRole("radio", { name: "すべて" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(group(page, "カテゴリー").getByRole("radio", { name: "就職・キャリア", includeHidden: true })).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Tab");
  await expect(group(page, "解決状態").getByRole("radio", { name: "すべて" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "検索する" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/questions\?q=/);
  // 検索した後は結果の見出しへフォーカスを移す。
  await expect(count(page)).toBeFocused();
  await expect(group(page, "カテゴリー").getByRole("radio", { name: "すべて", includeHidden: true })).toBeChecked();

  const link = page.getByRole("link", { name: seedTitle });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: seedTitle })).toBeVisible();
  await expect(page.getByText("初めてチームでWebアプリを作ります。", { exact: false })).toBeVisible();
  await expect(nav).toHaveAttribute("aria-current", "true");
  await page.getByRole("link", { name: "Q&A一覧へ" }).click();
  await expect(page).toHaveURL("/questions");
});

test("AC-01・AC-02 4カテゴリーと解決状態で絞り込め、非表示・削除済みの質問を件数と結果に含めない", async ({ page, baseURL }) => {
  await createQuestions(marker, [
    { title: "就職の未解決", category: "career" }, { title: "就職の解決済み", category: "career", resolution: "resolved" },
    { title: "雑談の未解決", category: "chat" }, { title: "見せない題名1", hidden: true }, { title: "見せない題名2", deleted: true },
  ]);
  await signIn(page, baseURL!, "poc_s002");
  await page.goto(`/questions?q=${marker}`);
  await expect(group(page, "カテゴリー").locator("label"))
    .toHaveText(["すべて", "就職・キャリア", "技術・学習", "制作・プロジェクト", "雑談"]);
  await expect(count(page)).toContainText("3件");
  await expect(page.getByText("見せない題名")).toHaveCount(0);

  await openFilters(page);
  await choose(page, "カテゴリー", "就職・キャリア");
  await page.getByRole("button", { name: "検索する" }).click();
  await expect(page).toHaveURL(new RegExp(`/questions\\?q=${marker}&category=career&resolution=all$`));
  await expect(count(page)).toContainText("2件");
  await expect(count(page)).toBeFocused();
  // 条件を適用している間は絞り込みを開いたままにし、見出しに現在の条件を示す。
  await expect(search(page).locator("summary")).toContainText("就職・キャリア・すべての状態");
  await choose(page, "解決状態", "解決済み");
  await page.getByRole("button", { name: "検索する" }).click();
  await expect(count(page)).toContainText("1件");
  await expect(page.getByRole("link", { name: "就職の解決済み" })).toBeVisible();
  // 適用中の条件を、入力欄に残す。
  await expect(group(page, "カテゴリー").getByRole("radio", { name: "就職・キャリア", includeHidden: true })).toBeChecked();
  await expect(group(page, "解決状態").getByRole("radio", { name: "解決済み", includeHidden: true })).toBeChecked();

  await choose(page, "カテゴリー", "制作・プロジェクト");
  await page.getByRole("button", { name: "検索する" }).click();
  await expect(page.getByText("条件に合う質問はありません。")).toBeVisible();
  await expect(count(page)).toBeFocused();

  await page.getByRole("button", { name: "条件をクリア" }).click();
  await expect(page).toHaveURL(/\/questions\??$/);
  await expect(count(page)).toBeFocused();
  await expect(page.getByRole("textbox", { name: "キーワード" })).toHaveValue("");
  await expect(group(page, "カテゴリー").getByRole("radio", { name: "すべて", includeHidden: true })).toBeChecked();
});

test("AC-02 条件を保ったまま「次へ」「前へ」でページを送り、結果の見出しへフォーカスを移す", async ({ page, baseURL }) => {
  await createQuestions(marker, Array.from({ length: 21 }, (_, index) => ({ title: `質問${String(index).padStart(2, "0")}` })));
  await signIn(page, baseURL!, "poc_s002");
  await page.goto(`/questions?q=${marker}`);
  const pager = page.getByRole("navigation", { name: "質問一覧のページ" });
  await expect(rows(page)).toHaveCount(20);
  await expect(pager).toContainText("全21件中 1〜20件目");
  const first = await rows(page).allTextContents();
  await pager.getByRole("link", { name: /^次へ/ }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(count(page)).toContainText("21件");
  await expect(count(page)).toBeFocused();
  await expect(pager).toContainText("全21件中 21〜21件目");
  await expect(pager).toContainText("2ページ中2ページ目");
  await expect(page).toHaveURL(new RegExp(`/questions\\?q=${marker}&cursor=[^&]+$`));
  expect(new Set([...first, ...await rows(page).allTextContents()]).size).toBe(21);
  // ページの位置は URL に残るため、読み直しても同じページを表示する。
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await pager.getByRole("link", { name: /^前へ/ }).click();
  await expect(rows(page)).toHaveCount(20);
  await expect(count(page)).toBeFocused();
  await expect(page).toHaveURL(`/questions?q=${marker}`);
});

test("形式の誤った条件と、条件の合わないカーソルを画面内で案内する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  await page.goto(`/questions?q=${"あ".repeat(101)}`);
  await expect(page.getByRole("alert").filter({ hasText: "検索条件を確認してください。（1件）" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "キーワード" })).toHaveAccessibleDescription(/キーワードは100文字以内で入力してください。/);
  await expect(page.getByRole("textbox", { name: "キーワード" })).toHaveValue("あ".repeat(101));
  // 画面内で検索したときは、修正が必要なキーワードの欄へフォーカスを移す。
  await page.getByRole("textbox", { name: "キーワード" }).fill("い".repeat(101));
  await page.getByRole("button", { name: "検索する" }).click();
  await expect(page.getByRole("textbox", { name: "キーワード" })).toHaveValue("い".repeat(101));
  await expect(page.getByRole("textbox", { name: "キーワード" })).toBeFocused();
  for (const query of ["category=unknown", "resolution=closed", "q=a&q=b"]) {
    await page.goto(`/questions?${query}`);
    await expect(page.getByRole("alert").filter({ hasText: "検索条件を確認してください。" })).toBeVisible();
  }
  await page.goto("/questions?cursor=invalid");
  await page.getByRole("link", { name: "最初のページを表示する" }).click();
  await expect(page).toHaveURL("/questions");
  await expect(count(page)).toBeVisible();
});

test("AC-05 本文を制限Markdownで表示し、危険な要素を描画しない", async ({ page, baseURL }) => {
  const [id] = await createQuestions(marker, [{
    title: "Markdownの質問", category: "projects",
    body: "# 見出し\n\n**強調** [資料](https://example.com/docs) [危険](javascript:alert(1))\n\n<img src=x onerror=alert(1)>\n\n```\n<div>コード</div>\n```",
  }]);
  await signIn(page, baseURL!, "poc_s002");
  await page.goto(`/questions/${id}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "Markdownの質問" })).toBeVisible();
  await expect(main.getByRole("heading", { level: 2, name: "見出し" })).toBeVisible();
  await expect(main.getByRole("link", { name: "資料" })).toHaveAttribute("href", "https://example.com/docs");
  await expect(main.getByText("<div>コード</div>")).toBeVisible();
  await expect(main.getByRole("link", { name: "危険" })).toHaveCount(0);
  await expect(main.locator("img, script")).toHaveCount(0);
  await expect(main.getByText("未解決")).toBeVisible();
  await expect(main.getByText("制作・プロジェクト")).toBeVisible();
});

test("AC-06 削除済み・非表示の質問は状態だけを案内し、本人と管理者には非表示の内容を示す", async ({ page, browser, baseURL }) => {
  const [hidden, deleted] = await createQuestions(marker, [
    { title: "非表示の題名", body: "非表示の本文", hidden: true }, { title: "削除済みの題名", body: "削除済みの本文", deleted: true },
  ]);
  await signIn(page, baseURL!, "poc_s002");
  for (const [id, message] of [[hidden, "この質問は現在表示できません。"], [deleted, "この質問は削除されました。"]] as const) {
    await page.goto(`/questions/${id}`);
    await expect(page.getByText(message)).toBeVisible();
    // 画面に見えない部分（埋め込みデータなど）にも、閲覧できない内容を含めない。
    const html = await page.content();
    for (const secret of ["非表示の題名", "非表示の本文", "削除済みの題名", "削除済みの本文", "e2eの投稿者名"]) expect(html).not.toContain(secret);
  }

  for (const username of ["poc_s001", "poc_school"]) {
    const context = await browser.newContext({ baseURL });
    const viewer = await context.newPage();
    await signIn(viewer, baseURL!, username);
    await viewer.goto(`/questions/${hidden}`);
    await expect(viewer.getByRole("heading", { level: 1, name: "非表示の題名" })).toBeVisible();
    await expect(viewer.getByText("この質問は管理者により非表示になっています。", { exact: false })).toBeVisible();
    await viewer.goto(`/questions/${deleted}`);
    await expect(viewer.getByText("この質問は削除されました。")).toBeVisible();
    expect(await viewer.content()).not.toContain("削除済みの本文");
    await context.close();
  }
});

test("未認証で一覧・質問を開くとログイン画面に移り、ログイン後の戻り先に条件とIDを引き継ぐ", async ({ page }) => {
  await page.goto("/questions?category=career");
  await expect(page).toHaveURL(`/login?returnTo=${encodeURIComponent("/questions?category=career")}`);
  const path = `/questions/${randomUUID()}`;
  await page.goto(path);
  await expect(page).toHaveURL(`/login?returnTo=${encodeURIComponent(path)}`);
});

test("存在しない質問と形式の誤ったIDは404と日本語の案内になる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s002");
  for (const id of [randomUUID(), "not-a-uuid"]) {
    const response = await page.goto(`/questions/${id}`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "ページが見つかりません" })).toBeVisible();
  }
});

test("モバイル幅でも、長い題名・本文を横スクロールなしで表示する", async ({ page, baseURL }) => {
  const [id] = await createQuestions(marker, [{
    title: "a".repeat(100), body: `${"b".repeat(300)}\n\n${"- ".repeat(15)}深いリスト\n\n\`\`\`\n${"c".repeat(300)}\n\`\`\``,
  }]);
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_s002");
  for (const path of [`/questions?q=${marker}`, `/questions/${id}`]) {
    await page.goto(path);
    await expect(page.getByText("a".repeat(100))).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.goto("/questions");
  await openFilters(page);
  for (const control of [
    page.getByRole("button", { name: "検索する" }), search(page).locator("summary"), group(page, "カテゴリー").locator("label").first(),
  ]) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});
