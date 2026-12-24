import { expect, test, type Page } from "@playwright/test";
import { userIdOf } from "./database";
import { routeFormSignIn, signIn } from "./session";

/**
 * 卒業生検索（GE-04）と公開プロフィール（GE-03）を実セッションで確認する（#8 ③④、#48 から移管した AC-03）。
 * 準備手順は docs/development/quality-and-poc.md の「ホストでのE2E」を参照する。seed のパスワードを記録に残さないため、
 * トレースなどを無効にする。
 */
test.use({ trace: "off", screenshot: "off", video: "off" });

/** 卒業生検索から、公開表示名のリンクで公開プロフィールを開き、そのパスを返す。 */
async function openProfileFromSearch(page: Page, displayName: string): Promise<string> {
  await page.goto(`/alumni?q=${encodeURIComponent(displayName)}`);
  await page.getByRole("link", { name: displayName, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: displayName })).toBeVisible();
  return new URL(page.url()).pathname;
}

/** 学科・年度の欄がある「絞り込み」の折りたたみを開く（学科・年度を指定していないときは閉じている。docs/DESIGN.md §8.2）。 */
async function openFilters(page: Page) {
  const disclosure = page.getByRole("search", { name: "卒業生の検索条件" }).locator("details");
  if (!await disclosure.evaluate((element: HTMLDetailsElement) => element.open)) {
    await disclosure.locator("summary").click();
  }
  await expect(page.getByRole("textbox", { name: "学科" })).toBeVisible();
}

test("#48 AC-03 未認証で可変パスの画面を開くと、戻り先付きでログイン画面に移り、ログイン後にその画面へ戻る", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  const path = await openProfileFromSearch(page, "あおい");
  expect(path).toMatch(/^\/users\/[A-Za-z0-9_-]+$/);

  await page.context().clearCookies();
  await page.goto(path);
  await expect(page).toHaveURL(`/login?returnTo=${encodeURIComponent(path)}`);

  // フォームを送信し、ログイン成功後の遷移で戻り先へ戻ることを確認する（再読み込みによる既存セッションの経路ではない）。
  await routeFormSignIn(page, baseURL!, "poc_s001");
  await page.getByLabel("ログインID").fill("poc_s001");
  await page.getByLabel("パスワード").fill("dummy-password-for-e2e");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { level: 1, name: "あおい" })).toBeVisible();
});

test("有効なセッションでログイン画面の戻り先を開くと、可変パスの画面へ移動する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  const path = await openProfileFromSearch(page, "あおい");
  await page.goto(`/login?returnTo=${encodeURIComponent(path)}`);
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { level: 1, name: "あおい" })).toBeVisible();
});

test("共通ナビから卒業生検索を開き、キーボードだけで検索してプロフィールを開ける", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/");
  await page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "卒業生検索" }).click();
  await expect(page).toHaveURL("/alumni");
  await expect(page.getByRole("heading", { level: 1, name: "卒業生検索" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "卒業生検索" }))
    .toHaveAttribute("aria-current", "page");

  await page.getByRole("textbox", { name: "キーワード" }).focus();
  await page.keyboard.type("あおい");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/alumni\?q=/);
  const results = page.getByRole("heading", { name: /検索結果/ });
  await expect(results).toContainText("1件");
  // 検索の後は、結果の見出しへフォーカスを移す。
  await expect(results).toBeFocused();

  const result = page.getByRole("link", { name: "あおい", exact: true });
  await result.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "あおい" })).toBeVisible();
  // 公開を許可された自己紹介は表示し、本人のみの関心分野は表示しない。
  await expect(page.getByText("開発用のサンプルプロフィールです。")).toBeVisible();
  await expect(page.getByText("関心分野")).toHaveCount(0);
});

test("本人が自分の公開プロフィールを開くと、ほかの利用者向けの表示と編集への導線を示す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_a001");
  await openProfileFromSearch(page, "あおい");
  await expect(page.getByText("あなたのプロフィールです。ほかの利用者には、この内容が表示されます。")).toBeVisible();
  // 本人には通報の「…」を出さない。
  await expect(page.getByRole("button", { name: /その他の操作/ })).toHaveCount(0);
  await page.getByRole("link", { name: "マイプロフィールを編集" }).click();
  await expect(page).toHaveURL("/me/profile");
});

test("所属区分・学科と年度・自己紹介を並べ、学校職員には学科・年度の登録なしを出さない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await openProfileFromSearch(page, "あおい");
  const profile = page.getByRole("article", { name: "あおい" });
  await expect(profile.getByText("卒業生", { exact: true })).toBeVisible();
  // 職種と学科・年度は、アイコンの代わりに読み上げ用の項目名で伝える。
  await expect(profile.getByRole("term").filter({ hasText: "学科・年度" })).toHaveCount(1);
  await expect(profile.getByRole("definition")).toHaveText(["IT学科（架空）　2026年度卒業"]);
  await expect(profile.getByText("開発用のサンプルプロフィールです。")).toBeVisible();
  await expect(page.getByRole("heading", { name: "所属" })).toHaveCount(0);

  await page.goto(`/users/${encodeURIComponent(await userIdOf("poc_school"))}`);
  const staff = page.getByRole("article", { name: "学校管理者（サンプル）" });
  await expect(staff.getByText("学校職員", { exact: true })).toBeVisible();
  await expect(staff.getByText("学科・年度の登録なし")).toHaveCount(0);
  await expect(staff.getByRole("term")).toHaveCount(0);
});

test("非表示中のプロフィールは、本人が見るときも状態の案内だけを表示する", async ({ page, browser, baseURL }) => {
  const path = `/users/${encodeURIComponent(await userIdOf("poc_hidden"))}`;
  await signIn(page, baseURL!, "poc_hidden");
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "プロフィール" })).toBeVisible();
  await expect(page.getByText("このプロフィールは現在表示できません。")).toBeVisible();
  await expect(page.getByRole("article").getByText("ゆう", { exact: true })).toHaveCount(0);
  await expect(page.getByText("あなたのプロフィールです。非表示の間は、ほかの利用者に内容は表示されません。")).toBeVisible();
  await expect(page.getByRole("link", { name: "マイプロフィールを編集" })).toBeVisible();

  // ほかの利用者には、アカウントの通報だけを「…」に出す。
  const other = await browser.newPage({ baseURL });
  try {
    await signIn(other, baseURL!, "poc_s001");
    await other.goto(path);
    await expect(other.getByText("このプロフィールは現在表示できません。")).toBeVisible();
    await expect(other.getByRole("article").getByText("ゆう", { exact: true })).toHaveCount(0);
    await other.getByRole("button", { name: "このアカウントのその他の操作" }).click();
    await expect(other.getByRole("button", { name: "アカウントを通報" })).toBeVisible();
    await expect(other.getByRole("button", { name: "プロフィールを通報", includeHidden: true })).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test("該当者がいない検索と、形式の誤った年度を画面内で案内する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni?q=" + encodeURIComponent("該当者のいないキーワード"));
  await expect(page.getByRole("heading", { name: /検索結果/ })).toContainText("0件");
  await expect(page.getByText("条件に合う卒業生・卒業予定者はいません。")).toBeVisible();

  await page.goto("/alumni?graduationYear=26");
  await expect(page.getByRole("alert").filter({ hasText: "検索条件を確認してください。" })).toBeVisible();
  // 絞り込みの欄の誤りは、折りたたみを開いて示す。
  await expect(page.getByRole("search").locator("details")).toHaveAttribute("open", "");
  await expect(page.getByRole("textbox", { name: "卒業年度" })).toHaveValue("26");
  await expect(page.getByRole("textbox", { name: "卒業年度" })).toHaveAccessibleDescription(/卒業年度は4桁の半角数字で入力してください。/);
  await expect(page.getByRole("textbox", { name: "入学年度" })).not.toHaveAttribute("aria-invalid");
});

test("不正な年度を入力して絞り込みを閉じても、検索すると年度の修正を案内する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni");
  await openFilters(page);
  const year = page.getByRole("textbox", { name: "卒業年度" });
  await year.fill("26");
  const disclosure = page.getByRole("search").locator("details");
  const summary = page.getByRole("alert").filter({ hasText: "検索条件を確認してください。（1件）" });

  // 同じ条件の再送でも、閉じた絞り込みを開き直す。
  for (let attempt = 0; attempt < 2; attempt++) {
    await disclosure.locator("summary").press("Enter");
    await expect(disclosure).not.toHaveAttribute("open", "");

    await page.getByRole("button", { name: "検索する" }).press("Enter");
    await expect(summary).toBeFocused();
    await expect(disclosure).toHaveAttribute("open", "");
    await expect(year).toHaveValue("26");
    await expect(year).toHaveAccessibleDescription(/卒業年度は4桁の半角数字で入力してください。/);
  }
});

test("検索の応答を待つ間にほかの一覧へ移ると、移った先ではフォーカスを動かさない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni");
  // 検索の応答を、ほかの画面へ移るまで返さない。
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/alumni\?q=/, async (route) => {
    await released;
    await route.continue().catch(() => {}); // 画面内の遷移で取り消された要求は続けない
  });
  await page.getByRole("textbox", { name: "キーワード" }).fill("あおい");
  await page.getByRole("button", { name: "検索する" }).click();

  await page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "Q&A", exact: true }).click();
  await expect(page).toHaveURL("/questions");
  const heading = page.locator("#question-results");
  await expect(heading).toBeVisible();
  release();
  // 移った先の一覧を作り直した後も、結果の見出しへフォーカスを移さない。
  await page.waitForTimeout(500);
  await expect(heading).not.toBeFocused();
  await expect(page).toHaveURL("/questions");
});

test("条件のクリアの応答を待つ間にホームへ移ると、あとで卒業生検索を開いてもフォーカスを動かさない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni?q=" + encodeURIComponent("あおい"));
  // 条件のクリア（/alumni への画面内の遷移）の応答を、ホームへ移るまで返さない。先読みと2回目以降の要求は止めない。
  let held = false;
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === "/alumni" && !url.searchParams.has("q"), async (route) => {
    if (held || route.request().headers()["next-router-prefetch"]) return route.continue();
    held = true;
    await released;
    await route.continue().catch(() => {}); // 画面内の遷移で取り消された要求は続けない
  });
  const menu = page.getByRole("navigation", { name: "主要メニュー" });
  await page.getByRole("button", { name: "条件をクリア" }).click();
  await expect.poll(() => held).toBe(true);

  await menu.getByRole("link", { name: "ホーム", exact: true }).click();
  await expect(page).toHaveURL("/");
  release();

  // 中断した要求は捨てられているため、あとで卒業生検索を開いても結果の見出しへフォーカスを移さない。
  await menu.getByRole("link", { name: "卒業生検索", exact: true }).click();
  await expect(page).toHaveURL("/alumni");
  const heading = page.locator("#alumni-results");
  await expect(heading).toBeVisible();
  await page.waitForTimeout(500);
  await expect(heading).not.toBeFocused();
});

test("キーワードと学科はコードポイントで100文字まで送信でき、超えた場合は入力を保って案内する", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  for (const [label, name] of [["キーワード", "q"], ["学科", "department"]] as const) {
    // 「𠮷」はUTF-16では2単位。画面で切り詰めず、APIと同じコードポイントの数え方で受け付ける。
    const accepted = "𠮷".repeat(100);
    await page.goto("/alumni");
    await openFilters(page);
    await page.getByRole("textbox", { name: label }).focus();
    await page.keyboard.insertText(accepted);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL((url) => url.searchParams.get(name) === accepted);
    await expect(page.getByRole("heading", { name: /検索結果/ })).toContainText("0件");

    const rejected = "𠮷".repeat(101);
    await page.goto("/alumni");
    await openFilters(page);
    await page.getByRole("textbox", { name: label }).focus();
    await page.keyboard.insertText(rejected);
    await page.keyboard.press("Enter");
    const summary = page.getByRole("alert").filter({ hasText: "検索条件を確認してください。（1件）" });
    await expect(summary).toBeVisible();
    // 検索の後は、修正が必要な欄の件数の案内へフォーカスを移す。
    await expect(summary).toBeFocused();
    await openFilters(page);
    // エラーは該当する欄だけに関連付ける。
    for (const other of ["キーワード", "学科", "入学年度", "卒業年度"]) {
      const input = page.getByRole("textbox", { name: other });
      if (other === label) {
        await expect(input).toHaveValue(rejected);
        await expect(input).toHaveAttribute("aria-invalid", "true");
        await expect(input).toHaveAccessibleDescription(new RegExp(label + "は100文字以内で入力してください。"));
      } else {
        await expect(input).not.toHaveAttribute("aria-invalid");
        await expect(input).not.toHaveAccessibleDescription(/100文字以内/);
      }
    }
    await expect(page.getByText(label + "は100文字以内で入力してください。")).toBeVisible();
  }
});

const filterLabels = ["キーワード", "学科", "入学年度", "卒業年度"] as const;

async function fillFilters(page: Page) {
  await openFilters(page);
  await page.getByRole("textbox", { name: "キーワード" }).fill("みなと");
  await page.getByRole("textbox", { name: "学科" }).fill("未送信の学科");
  await page.getByRole("textbox", { name: "入学年度" }).fill("2024");
  await page.getByRole("textbox", { name: "卒業年度" }).fill("2025");
}

async function expectFiltersEmpty(page: Page) {
  // 条件を消すと絞り込みの折りたたみは閉じるため、閉じた欄も含めて確かめる。
  for (const label of filterLabels) await expect(page.getByRole("textbox", { name: label, includeHidden: true })).toHaveValue("");
}

test("検索前でも「条件をクリア」で未送信の入力を消し、そのまま検索しても消した条件を送らない", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni");
  await fillFilters(page);
  await page.getByRole("button", { name: "条件をクリア" }).click();
  await expectFiltersEmpty(page);

  await page.getByRole("button", { name: "検索する" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/alumni" && url.searchParams.has("q"));
  expect([...new URL(page.url()).searchParams.values()].every((value) => value === "")).toBe(true);
  await expect(page.getByRole("heading", { name: /検索結果/ })).toContainText("2件");
});

test("検索後に「条件をクリア」をキーボードで押すと、適用済みと未送信の条件を両方消す", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni?q=" + encodeURIComponent("あおい"));
  await expect(page.getByRole("heading", { name: /検索結果/ })).toContainText("1件");
  await fillFilters(page);
  await page.getByRole("button", { name: "条件をクリア" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /検索結果/ })).toContainText("2件");
  await expectFiltersEmpty(page);
});

test("検索後に共通ナビから卒業生検索を開き直すと、入力欄を適用中の条件にそろえる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni?q=" + encodeURIComponent("あおい"));
  await fillFilters(page);
  await page.getByRole("navigation", { name: "主要メニュー" }).getByRole("link", { name: "卒業生検索" }).click();
  await expect(page.getByRole("heading", { name: /検索結果/ })).toContainText("2件");
  await expectFiltersEmpty(page);
});

test("幅768px以上では人のカードを2列に並べ、カードのどこを押してもプロフィールを開ける", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni");
  const cards = page.getByRole("list").filter({ has: page.getByRole("link", { name: "あおい", exact: true }) }).getByRole("listitem");
  await expect(cards).toHaveCount(2);
  const [first, second] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()]);
  expect(Math.abs(first!.y - second!.y)).toBeLessThan(1);
  expect(second!.x).toBeGreaterThan(first!.x + first!.width - 1);
  // 1ページに収まるときは、ページ送りを出さない。
  await expect(page.getByRole("navigation", { name: "検索結果のページ" })).toHaveCount(0);
  // カードの右端（名前の外）を押しても開ける。
  const card = cards.filter({ hasText: "あおい" });
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  await page.mouse.click(box.x + box.width - 16, box.y + box.height / 2);
  await expect(page.getByRole("heading", { level: 1, name: "あおい" })).toBeVisible();
});

test("存在しない利用者のプロフィールは404と日本語の案内になり、ホームへ戻れる", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "poc_s001");
  const response = await page.goto("/users/no-such-user");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "ページが見つかりません" })).toBeVisible();
  await page.getByRole("link", { name: "ホームへ戻る" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { level: 1, name: "ホーム" })).toBeVisible();
});

test("モバイル幅でも横スクロールなしで、検索条件と結果を使える", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, baseURL!, "poc_s001");
  await page.goto("/alumni");
  await expect(page.getByRole("heading", { level: 1, name: "卒業生検索" })).toBeVisible();
  await openFilters(page);
  for (const label of ["キーワード", "学科", "入学年度", "卒業年度"]) {
    await expect(page.getByRole("textbox", { name: label })).toBeVisible();
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const button = page.getByRole("button", { name: "検索する" });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("link", { name: "あおい", exact: true })).toBeVisible();
});
