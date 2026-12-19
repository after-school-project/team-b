import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChannelList } from "@/app/channels/channel-list";
import { ChannelView } from "@/app/channels/channel-view";
import { activityLabel, continuesGroup, dayHeading, splitLinks, writerName } from "@/app/channels/format";
import { mergeComments, refreshThread, threadOf } from "@/app/channels/thread";
import type { ChannelCommentView, ChannelWriter } from "@/channels/views";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

/** チャンネルの一覧と詳細（CH-01〜03、#157）。 */

const now = "2026-12-19T05:00:00.000Z"; // 東京 14:00
const named = (userId: string, isSelf = false): ChannelWriter => ({ anonymous: false, author: { userId, displayName: `名前${userId}` }, isSelf });
const anonymous = (alias: string, isSelf = false): ChannelWriter => ({ anonymous: true, alias, isSelf });
const noCommentCapabilities = { canDelete: false, canReport: false, canHide: false, canRestore: false, canRevealWriter: false };

function comment(id: string, createdAt: string, change: Partial<ChannelCommentView> = {}): ChannelCommentView {
  return {
    id, channelId: "ch", publicationState: "public", createdAt, writer: named("a"), body: `本文${id}`, version: 1,
    capabilities: noCommentCapabilities, ...change,
  } as ChannelCommentView;
}

const gone = (id: string, createdAt: string, publicationState: "deleted" | "hidden") =>
  comment(id, createdAt, { publicationState, writer: null, body: null, version: null });

describe("日時の表示（東京時間）", () => {
  it.each([
    ["2026-12-19T04:59:30.000Z", "たった今"],
    ["2026-12-19T05:00:10.000Z", "たった今"],
    ["2026-12-19T04:54:00.000Z", "6分前"],
    ["2026-12-19T02:00:00.000Z", "3時間前"],
    ["2026-12-18T05:00:01.000Z", "23時間前"],
    ["2026-12-18T04:00:00.000Z", "昨日"],
    ["2026-12-17T14:59:00.000Z", "12/17"],
    ["2025-12-17T14:59:00.000Z", "2025/12/17"],
  ])("最後の書き込み %s は「%s」", (value, expected) => {
    expect(activityLabel(value, now)).toBe(expected);
  });

  it("日付の区切りは、東京の日付で今日・昨日・月日(曜)にする", () => {
    expect(dayHeading("2026-12-18T15:00:00.000Z", now)).toBe("今日");
    expect(dayHeading("2026-12-18T14:59:59.000Z", now)).toBe("昨日");
    expect(dayHeading("2026-12-11T03:00:00.000Z", now)).toBe("12月11日(金)");
    expect(dayHeading("2025-12-11T03:00:00.000Z", now)).toBe("2025年12月11日(木)");
  });
});

describe("本文のリンク", () => {
  const links = (line: string) => splitLinks(line).flatMap(({ href }) => href ?? []);

  it.each([
    ["資料は https://example.com/a?b=1#c です", ["https://example.com/a?b=1#c"]],
    ["（https://example.com/a）を見る。", ["https://example.com/a"]],
    ["https://example.com/a。次の文", ["https://example.com/a"]],
    ["See https://example.com/a.", ["https://example.com/a"]],
    ["(https://example.com/a)", ["https://example.com/a"]],
    ["https://example.com/wiki/A_(b)", ["https://example.com/wiki/A_(b)"]],
    ["http://a.example と https://b.example", ["http://a.example", "https://b.example"]],
    ["javascript:alert(1) ftp://example.com data:text/html,x", []],
    ["https:// だけ", []],
  ])("%s", (line, expected) => {
    expect(links(line)).toEqual(expected);
    // 分けても、元の文字は1字も変わらない。
    expect(splitLinks(line).map(({ text }) => text).join("")).toBe(line);
  });
});

describe("書き込みのまとめ方", () => {
  const first = comment("1", "2026-12-19T01:00:00.000Z");

  it("同じ書き手が5分以内に続けた書き込みだけをまとめる", () => {
    expect(continuesGroup(undefined, first)).toBe(false);
    expect(continuesGroup(first, comment("2", "2026-12-19T01:05:00.000Z"))).toBe(true);
    expect(continuesGroup(first, comment("2", "2026-12-19T01:05:00.001Z"))).toBe(false);
    expect(continuesGroup(first, comment("2", "2026-12-19T01:01:00.000Z", { writer: named("b") }))).toBe(false);
    expect(continuesGroup(first, gone("2", "2026-12-19T01:01:00.000Z", "deleted"))).toBe(false);
  });

  it("匿名は記号ごとにまとめ、同じ人でも名前のある書き込みとはまとめない", () => {
    const anon = comment("1", "2026-12-19T01:00:00.000Z", { writer: anonymous("3f2a", true) });
    const next = (writer: ChannelWriter) => comment("2", "2026-12-19T01:01:00.000Z", { writer });
    expect(continuesGroup(anon, next(anonymous("3f2a", true)))).toBe(true);
    expect(continuesGroup(anon, next(anonymous("91c0")))).toBe(false);
    expect(continuesGroup(anon, next(named("a", true)))).toBe(false);
    expect(continuesGroup(comment("1", "2026-12-19T01:00:00.000Z", { writer: named("a", true) }), next(anonymous("3f2a", true)))).toBe(false);
  });

  it("匿名の書き手の名前は、記号だけで示す", () => {
    expect(writerName(anonymous("3f2a"))).toBe("匿名#3f2a");
    expect(writerName(named("a"))).toBe("名前a");
  });
});

describe("表示中の書き込みへの反映", () => {
  const at = (minute: number) => `2026-12-19T01:${String(minute).padStart(2, "0")}:00.000Z`;
  const ids = (items: ChannelCommentView[]) => items.map(({ id }) => id);

  it("新しい順に届いた書き込みを古い順に並べ、重複させない", () => {
    const thread = threadOf({ items: [comment("3", at(3)), comment("2", at(2))], nextCursor: "c" });
    expect(ids(thread.items)).toEqual(["2", "3"]);
    expect(ids(mergeComments(thread.items, [comment("2", at(2)), comment("1", at(1))]))).toEqual(["1", "2", "3"]);
  });

  it("遅れて届いた古い内容で、削除や新しい版を上書きしない", () => {
    const deleted = gone("1", at(1), "deleted");
    expect(mergeComments([deleted], [comment("1", at(1))])).toEqual([deleted]);
    expect(mergeComments([comment("1", at(1), { version: 3 })], [comment("1", at(1), { version: 2 })])[0].version).toBe(3);
    expect(mergeComments([comment("1", at(1), { version: 3 })], [deleted])).toEqual([deleted]);
  });

  it("取得し直しても、読み込み済みの古い書き込みと続きの位置を残す", () => {
    const shown = { ...threadOf({ items: [comment("2", at(2))], nextCursor: "c1" }), items: [comment("1", at(1)), comment("2", at(2))], nextCursor: "older" };
    const refreshed = refreshThread(shown, { items: [comment("3", at(3)), comment("2", at(2))], nextCursor: "c2" });
    expect(ids(refreshed.items)).toEqual(["1", "2", "3"]);
    expect(refreshed.nextCursor).toBe("older");
  });

  it("間の書き込みが抜けるときは、最新のページからやり直す", () => {
    const refreshed = refreshThread(threadOf({ items: [comment("1", at(1))], nextCursor: null }),
      { items: [comment("9", at(9)), comment("8", at(8))], nextCursor: "c" });
    expect(ids(refreshed.items)).toEqual(["8", "9"]);
    expect(refreshed.nextCursor).toBe("c");
  });
});

describe("書き込んだ直後の取得し直し", () => {
  it("ほかの人の書き込みが1ページ分を超えて増えていたら、自分の書き込みと重なっても最新のページからやり直す", () => {
    const at = (n: number) => new Date(Date.UTC(2026, 11, 19, 1, 0, n)).toISOString();
    const all = Array.from({ length: 52 }, (_, index) => comment(String(index + 1), at(index + 1)));
    const opened = threadOf({ items: [all[0]], nextCursor: null });
    const posted = { ...opened, items: mergeComments(opened.items, [all[51]]) };
    const refreshed = refreshThread(posted, { items: all.slice(2).reverse(), nextCursor: "older" });
    expect(refreshed.items.map(({ id }) => id)).toEqual(all.slice(2).map(({ id }) => id));
    // 1・2件目は「以前の書き込みを表示」で読み込める。
    expect(refreshed.nextCursor).toBe("older");
  });
});

type ViewProps = ComponentProps<typeof ChannelView>;

function renderChannel(change: Partial<ViewProps["channel"]> = {}, items: ChannelCommentView[] = [], props: Partial<ViewProps> = {}) {
  return renderToStaticMarkup(createElement(ChannelView, {
    channel: {
      id: "ch", publicationState: "public", builtin: false, name: "資格", description: "資格の話", creator: named("c"),
      createdAt: "2026-12-01T00:00:00.000Z", lastActivityAt: "2026-12-01T00:00:00.000Z", version: 1, myAlias: null,
      deletionImpact: null, ...change,
      capabilities: {
        canComment: true, canDelete: false, canReport: false, canHide: false, canRestore: false, canRevealWriter: false,
        ...change.capabilities,
      },
    },
    comments: { items: [...items].reverse(), nextCursor: null }, past: false, now, canBeAnonymous: true, ...props,
  }));
}

describe("CH-02 チャンネルの表示", () => {
  it("匿名の書き手は記号だけを示し、プロフィールへのリンクを付けない。自分の匿名の書き込みには（あなた）を添える", () => {
    const html = renderChannel({}, [
      comment("1", "2026-12-19T01:00:00.000Z", { writer: anonymous("3f2a") }),
      comment("2", "2026-12-19T01:01:00.000Z", { writer: anonymous("91c0", true) }),
      comment("3", "2026-12-19T01:02:00.000Z", { writer: named("b") }),
    ]);
    expect(html).toContain("匿名#3f2a</span>");
    expect(html).toMatch(/匿名#91c0<span[^>]*>（あなた）<\/span>/);
    expect(html.match(/href="\/users\/[^"]+"/g)).toEqual(['href="/users/b"']);
  });

  it("本文は文字のまま表示し、URL は外部サイトと分かるリンクにする", () => {
    const html = renderChannel({}, [comment("1", "2026-12-19T01:00:00.000Z", { body: "<b>太字</b>\nhttps://example.com/a" })]);
    expect(html).toContain("&lt;b&gt;太字&lt;/b&gt;");
    expect(html).toMatch(/href="https:\/\/example\.com\/a" target="_blank" rel="noopener noreferrer"/);
    expect(html).toContain("（外部サイトが新しいタブで開きます）");
  });

  it("削除済み・表示できない書き込みは跡だけを示す", () => {
    const html = renderChannel({}, [
      gone("1", "2026-12-19T01:00:00.000Z", "deleted"), gone("2", "2026-12-19T01:01:00.000Z", "hidden"),
    ]);
    expect(html).toContain("削除されたコメント");
    expect(html).toContain("表示できないコメント");
    expect(html).not.toContain("その他の操作");
  });

  it("操作の入口は capabilities のとおりに出す", () => {
    expect(renderChannel()).not.toContain("チャンネルのその他の操作");
    const html = renderChannel({
      creator: anonymous("3f2a"),
      capabilities: { canComment: true, canDelete: false, canReport: true, canHide: true, canRestore: false, canRevealWriter: true },
    });
    expect(html).toContain("チャンネルを非表示にする");
    expect(html).toContain("ユーザーを確認");
    expect(html).toContain("チャンネルを通報");
    expect(html).not.toContain("チャンネルを削除");
  });

  it("学校管理者（匿名を選べない利用者）には匿名のスイッチを出さない", () => {
    expect(renderChannel()).toContain('role="switch"');
    expect(renderChannel({}, [], { canBeAnonymous: false })).not.toContain('role="switch"');
  });

  it("書き込めないときは、入力欄の代わりに理由を示す", () => {
    const capabilities = { canComment: false, canDelete: false, canReport: false, canHide: false, canRestore: false, canRevealWriter: false };
    const hiddenProfile = renderChannel({ capabilities });
    expect(hiddenProfile).toContain("プロフィールが非表示のため、チャンネルの作成と書き込みはできません。");
    expect(hiddenProfile).not.toContain("<textarea");
    expect(renderChannel({ publicationState: "hidden", capabilities })).toContain("このチャンネルには書き込めません。");
  });
});

describe("CH-01 チャンネルの一覧", () => {
  const channel = (id: string) => ({ id, name: `名前${id}`, builtin: false, lastActivityAt: "2026-12-19T04:54:00.000Z" });
  const render = (props: Partial<ComponentProps<typeof ChannelList>> = {}) => renderToStaticMarkup(createElement(ChannelList, {
    now, active: { items: [channel("a"), channel("b")], nextCursor: null, totalCount: 2 },
    inactive: { items: [channel("old")], nextCursor: null, totalCount: 1 }, canCreate: true, canBeAnonymous: true, ...props,
  }));

  it("開いているチャンネルだけを現在地にし、書き込みのないチャンネルを折りたたむ", () => {
    const html = render({ currentId: "b" });
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*href="\/channels\/b"|href="\/channels\/b"[^>]*aria-current="page"/);
    expect(html).toMatch(/<details class="[^"]*">/);
    expect(render({ currentId: "old" })).toMatch(/<details [^>]*open=""/);
    expect(render({ inactive: { items: [], nextCursor: null, totalCount: 0 } })).not.toContain("<details");
  });

  it("プロフィールが非表示の利用者には、作成の入口の代わりに理由を示す", () => {
    expect(render()).toContain('aria-label="チャンネルを作成"');
    const html = render({ canCreate: false });
    expect(html).not.toContain('aria-label="チャンネルを作成"');
    expect(html).toContain("プロフィールが非表示のため、チャンネルの作成と書き込みはできません。");
  });
});
