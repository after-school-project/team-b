import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/" }));
/**
 * `all` が true の間は、未実装の画面も含めて全導線を実装済みとして描画する（リンク・現在地・未読表示の確認用）。
 * `unavailable` の導線は、実装済みでも未実装として描画する（共通ナビの導線がすべて実装済みになった後も「準備中」の表示を確認するため）。
 */
const availability = vi.hoisted(() => ({ all: false, unavailable: new Set<string>() }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}));

vi.mock("@/components/app-shell/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/app-shell/navigation")>();
  return {
    ...actual,
    isNavItemAvailable: (item: { href: string }) =>
      availability.all || (!availability.unavailable.has(item.href) && actual.isNavItemAvailable(item)),
  };
});

import { AppShell, type AppShellProps } from "@/components/app-shell/AppShell";
import {
  ACCOUNT_NAV_ITEMS,
  ADMIN_NAV_ITEM,
  NOTIFICATION_NAV_ITEM,
  PRIMARY_NAV_ITEMS,
  formatUnreadCount,
  getAriaCurrent,
  isNavItemActive,
} from "@/components/app-shell/navigation";
import { EmptyState, ErrorState, LoadingState } from "@/components/feedback/StateMessage";

/** 共通ナビの導線のうち、実装済みの画面（`implementedScreenRoutes`）。ほかは「準備中」として押せない状態にする。 */
const implementedNavHrefs = new Set([
  "/", "/questions", "/channels", "/notices", "/events", "/alumni", "/me/profile", "/me/questions", "/me/notices", "/me/events", "/me/security", "/notifications", "/admin",
]);

/** `viewerUnread` は `requireAppScreen` がサーバーで数えた件数、`unread` は開発用プレビューが渡す仮の件数。 */
function renderShell(options: {
  canAccessAdmin: boolean; pathname?: string; unread?: number; viewerUnread?: number; hero?: boolean;
}) {
  navigation.pathname = options.pathname ?? "/";
  const props: Omit<AppShellProps, "children"> = {
    viewer: {
      displayName: "架空 太郎", canAccessAdmin: options.canAccessAdmin, unreadNotificationCount: options.viewerUnread,
    },
    unreadNotificationCount: options.unread,
    hero: options.hero,
  };
  return renderToStaticMarkup(
    createElement(AppShell, props as AppShellProps, createElement("h1", null, "仮ページ")),
  );
}

describe("共通ナビゲーションの導線定義", () => {
  it("主要導線は設計書のURLで、ホーム・Q&A・チャンネル・お知らせ・イベント・卒業生検索の順に並ぶ", () => {
    expect(PRIMARY_NAV_ITEMS.map((item) => [item.label, item.href])).toEqual([
      ["ホーム", "/"],
      ["Q&A", "/questions"],
      ["チャンネル", "/channels"],
      ["お知らせ", "/notices"],
      ["イベント", "/events"],
      ["卒業生検索", "/alumni"],
    ]);
  });

  it("本人メニューにマイプロフィールを含む", () => {
    expect(ACCOUNT_NAV_ITEMS[0]).toMatchObject({ label: "マイプロフィール", href: "/me/profile" });
  });

  it.each([
    ["/", "/", true],
    ["/questions", "/", false],
    ["/questions", "/questions", true],
    ["/questions/abc", "/questions", true],
    ["/questions/", "/questions", true],
    ["/questions?q=test", "/questions", true],
    ["/questionsx", "/questions", false],
    ["/me/questions", "/questions", false],
    ["/notifications", "/notices", false],
  ])("%s は %s の導線として現在地=%s", (pathname, href, expected) => {
    expect(isNavItemActive(pathname, href)).toBe(expected);
  });

  it("対象画面は page、配下の画面は true を aria-current に設定する", () => {
    expect(getAriaCurrent("/questions", "/questions")).toBe("page");
    expect(getAriaCurrent("/questions/abc/edit", "/questions")).toBe("true");
    expect(getAriaCurrent("/events", "/questions")).toBeUndefined();
  });

  it.each([
    [undefined, null],
    [0, null],
    [-1, null],
    [Number.NaN, null],
    [3, "3"],
    [99, "99"],
    [100, "99+"],
  ])("未読件数 %s の表示は %s", (count, expected) => {
    expect(formatUnreadCount(count)).toBe(expected);
  });
});

describe("導線の実装状況", () => {
  it("実装済みの画面の導線を押せる状態にする", async () => {
    const actual = await vi.importActual<typeof import("@/components/app-shell/navigation")>(
      "@/components/app-shell/navigation",
    );
    for (const item of [...PRIMARY_NAV_ITEMS, ...ACCOUNT_NAV_ITEMS, NOTIFICATION_NAV_ITEM, ADMIN_NAV_ITEM]) {
      expect(actual.isNavItemAvailable(item), item.href).toBe(implementedNavHrefs.has(item.href));
    }
  });
});

describe("AppShell（未実装の画面がある状態）", () => {
  beforeEach(() => {
    navigation.pathname = "/";
    availability.all = false;
    // 共通ナビの導線はすべて実装済みのため、1つを未実装として扱う。
    availability.unavailable = new Set(["/me/events"]);
    return () => { availability.unavailable = new Set(); };
  });

  it("実装済みの画面だけをリンクにし、未実装の画面は押せない「準備中」として表示する", () => {
    const html = renderShell({ canAccessAdmin: false });
    for (const href of implementedNavHrefs) {
      if (href !== ADMIN_NAV_ITEM.href && !availability.unavailable.has(href)) expect(html).toContain(`href="${href}"`);
    }
    for (const item of [...PRIMARY_NAV_ITEMS, ...ACCOUNT_NAV_ITEMS, NOTIFICATION_NAV_ITEM]) {
      if (implementedNavHrefs.has(item.href) && !availability.unavailable.has(item.href)) continue;
      expect(html).not.toContain(`href="${item.href}"`);
      expect(html).toContain(item.label.replaceAll("&", "&amp;"));
    }
    expect(html).toContain("準備中");
    expect(html).toContain("（</span>準備中<span");
  });

  it("有効な管理者に管理ホームの導線を表示する", () => {
    const admin = renderShell({ canAccessAdmin: true });
    expect(admin).toContain(ADMIN_NAV_ITEM.label);
    expect(admin).toContain('href="/admin"');

    expect(renderShell({ canAccessAdmin: false })).not.toContain(ADMIN_NAV_ITEM.label);
  });

  it("通知の導線に、サーバーで数えた未読件数（viewer の値）を表示する", () => {
    const html = renderShell({ canAccessAdmin: false, viewerUnread: 3 });
    // 件数はバッジ（読み上げない）と、リンクの名前（「通知（未読3件）」）の両方で示す。
    expect(html).toMatch(/href="\/notifications"[^>]*><svg [^>]*aria-hidden="true"[^]*?<span class="[^"]+">通知（未読3件）<\/span><span class="[^"]+" aria-hidden="true">3<\/span><\/a>/);
    expect(renderShell({ canAccessAdmin: false, viewerUnread: 0 })).not.toContain("未読");
    expect(renderShell({ canAccessAdmin: false })).not.toContain("未読");
  });

  it("開発用プレビューが渡した未読件数は、viewer の値より優先する", () => {
    expect(renderShell({ canAccessAdmin: false, viewerUnread: 3, unread: 5 })).toContain("（未読5件）");
    expect(renderShell({ canAccessAdmin: false, viewerUnread: 3, unread: 0 })).not.toContain("未読");
  });
});

describe("AppShell（全画面を実装済みとした場合）", () => {
  beforeEach(() => {
    navigation.pathname = "/";
    availability.all = true;
  });

  it("本文への移動リンク、主要メニュー、通知、本人メニュー、本文を表示する", () => {
    const html = renderShell({ canAccessAdmin: false });

    expect(html).toContain('href="#main-content"');
    expect(html).toContain("本文へ移動");
    expect(html).toMatch(/<nav [^>]*aria-label="主要メニュー"/);
    expect(html).toContain('<main id="main-content"');
    expect(html).toContain("<h1>仮ページ</h1>");
    for (const item of [...PRIMARY_NAV_ITEMS, ...ACCOUNT_NAV_ITEMS]) {
      expect(html).toContain(`href="${item.href}"`);
    }
    expect(html).toContain('href="/notifications"');
    expect(html).toContain("架空 太郎");
  });

  it("全面のヒーローがある画面（ホーム）でも、同じヘッダー・本文への移動リンク・本文を1つずつ表示する", () => {
    const html = renderShell({ canAccessAdmin: true, hero: true });
    const plain = renderShell({ canAccessAdmin: true });
    const headerOf = (markup: string) => /<header[^>]*>([\s\S]*?)<\/header>/.exec(markup)?.[1];
    expect(headerOf(html)).toBeDefined();
    expect(headerOf(html)).toBe(headerOf(plain));
    expect(html.match(/<header/g)).toHaveLength(1);
    expect(html.match(/<main id="main-content"/g)).toHaveLength(1);
    expect(html).toContain("href=\"#main-content\"");
    expect(html).toContain("<h1>仮ページ</h1>");
  });

  it("管理権限がない場合は管理エリアへの導線を出力しない", () => {
    const html = renderShell({ canAccessAdmin: false });
    expect(html).not.toContain('href="/admin"');
    expect(html).not.toContain("管理エリアへ");
  });

  it("有効な管理権限がある場合だけ、広い画面のヘッダーと狭い画面のメニューの末尾に「管理エリア」を表示する", () => {
    const html = renderShell({ canAccessAdmin: true });
    expect(html.match(/<a [^>]*href="\/admin"[^>]*>管理エリア</g)).toHaveLength(2);
    expect(html).not.toContain("管理エリアへ");
    // 狭い画面のメニューでは、主要メニューの後に置く。マイメニューの中には置かない。
    const mobilePanel = html.slice(html.lastIndexOf('aria-label="主要メニュー"'));
    expect(mobilePanel.indexOf('href="/alumni"')).toBeLessThan(mobilePanel.indexOf('href="/admin"'));
    const accountPanel = html.slice(html.indexOf("ログイン中"), html.indexOf("ログアウト"));
    expect(accountPanel).not.toContain('href="/admin"');
  });

  it("ロゴとアプリ名をホームへのリンクにし、ロゴは読み上げない。フッターにも置く", () => {
    const html = renderShell({ canAccessAdmin: false });
    const brands = html.match(/<a (?=[^>]*href="\/")(?=[^>]*aria-label="After School Project ホーム")[^>]*>[^]*?<\/a>/g) ?? [];
    expect(brands).toHaveLength(2);
    for (const brand of brands) {
      expect(brand).toMatch(/<img [^>]*src="\/images\/logo\/school-logo.webp"[^>]*alt=""/);
      expect(brand).toContain("After School Project</span>");
    }
    expect(html).toMatch(/<footer [^>]*>[^]*© AFTER SCHOOL PROJECT[^]*<\/footer>/);
  });

  it("マイメニューは本人の導線の後に、区切ってログアウトを置く", () => {
    const html = renderShell({ canAccessAdmin: false });
    const account = html.slice(html.indexOf("ログイン中"));
    const lastItem = account.indexOf(`href="${ACCOUNT_NAV_ITEMS.at(-1)!.href}"`);
    expect(lastItem).toBeGreaterThan(0);
    expect(account.indexOf(">ログアウト</button>")).toBeGreaterThan(lastItem);
  });

  it("現在地の導線に aria-current を設定する", () => {
    const html = renderShell({ canAccessAdmin: false, pathname: "/questions" });
    expect(html).toMatch(/aria-current="page" href="\/questions"/);
    expect(html).not.toMatch(/aria-current="[^"]+" href="\/"/);
  });

  it("開閉ボタンは閉じた状態で aria-expanded と aria-controls を持つ", () => {
    const html = renderShell({ canAccessAdmin: false });
    expect(html).toMatch(/aria-expanded="false" aria-controls="([^"]+)"[^>]*><svg [^]*?<span class="[^"]+">メニュー<\/span><\/button>/);
    expect(html).toMatch(/aria-expanded="false" aria-controls="[^"]+"[^>]*><svg [^]*?<span class="[^"]+">マイメニュー<\/span><\/button>/);
    // 閉じている間は、開く対象を隠しておく。
    for (const [, id] of html.matchAll(/aria-controls="([^"]+)"/g)) {
      expect(html).toMatch(new RegExp(`id="${id}"[^>]*hidden=""`));
    }
  });

  it("未読件数を数字と読み上げ用の文言で表示し、0件では表示しない", () => {
    expect(renderShell({ canAccessAdmin: false, unread: 3 })).toContain("（未読3件）");
    expect(renderShell({ canAccessAdmin: false, unread: 0 })).not.toContain("未読");
  });
});

describe("状態表示部品", () => {
  it("読み込み中は status として通知する", () => {
    const html = renderToStaticMarkup(createElement(LoadingState));
    expect(html).toContain('role="status"');
    expect(html).toContain("読み込み中…");
  });

  it("空状態は見出しと補足、操作を表示する", () => {
    const html = renderToStaticMarkup(
      createElement(EmptyState, {
        title: "まだ質問はありません。",
        description: "補足",
        action: createElement("a", { href: "/questions/new" }, "質問を投稿"),
        headingLevel: 3,
      }),
    );
    expect(html).toContain("<h3");
    expect(html).toContain("まだ質問はありません。");
    expect(html).toContain('href="/questions/new"');
    expect(html).not.toContain('role="alert"');
  });

  it("共通エラーは alert として既定文言とエラーラベルを表示する", () => {
    const html = renderToStaticMarkup(createElement(ErrorState));
    expect(html).toContain('role="alert"');
    expect(html).toContain("エラー");
    expect(html).toContain("読み込めませんでした。もう一度お試しください。");
    expect(html).toContain("<h2");
  });
});
