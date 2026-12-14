import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { containing } from "../../src/api/list-filters";
import { noCapabilities } from "../../src/auth/capabilities";
import { NoticeResults, PublicNoticeDetail } from "../../src/app/notices/components";
import { NoticeSearchForm } from "../../src/app/notices/notice-search-form";
import { NoticeForm } from "../../src/app/notices/notice-forms";
import { MyNoticeFilter } from "../../src/app/me/notices/my-notice-filter";
import { ManagedNoticeMain, NoticeRequestHistory } from "../../src/app/me/notices/my-notice-parts";
import {
  createNoticeInput, parseMyNoticeQuery, parsePublicNoticeQuery, parseRequestQuery,
  type ManagedContent, type NoticeListItem, type PublicNotice,
} from "../../src/notices/notices";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

const noticeId = "0b6f2c1e-5d4a-4c3b-9a8f-7e6d5c4b3a21";

describe("お知らせAPI入力", () => {
  it("仮カテゴリーだけを受け付け、タイトル・本文の境界と正規化を適用する", () => {
    expect(createNoticeInput.parse({
      title: "  お知らせ  ", body: "本文\r\n続き", categoryCode: "general",
    })).toEqual({ title: "お知らせ", body: "本文\n続き", categoryCode: "general" });
    expect(createNoticeInput.safeParse({ title: "", body: "本文", categoryCode: "general" }).success).toBe(false);
    expect(createNoticeInput.safeParse({ title: "題名", body: "本文", categoryCode: "other" }).success).toBe(false);
    expect(createNoticeInput.safeParse({
      title: "題名", body: "本文", categoryCode: "general", authorId: "forged",
    }).success).toBe(false);
  });

  it("検索条件を正規化し、一覧ごとに許可したクエリーだけを受け付ける", () => {
    expect(parsePublicNoticeQuery(new URL("https://example.test/?q=%20React%20&limit=5"))).toEqual({
      q: "React", limit: 5, cursor: undefined,
    });
    expect(parsePublicNoticeQuery(new URL("https://example.test/"))).toEqual({ limit: 20 });
    expect(parseMyNoticeQuery(new URL("https://example.test/?state=deleted&sort=updated_desc"))).toMatchObject({
      state: "deleted", sort: "updated_desc", limit: 20,
    });
    expect(parseRequestQuery(new URL("https://example.test/?limit=1"))).toMatchObject({ limit: 1 });
    expect(() => parseMyNoticeQuery(new URL("https://example.test/?q=private"))).toThrow();
    expect(() => parseRequestQuery(new URL("https://example.test/?state=pending"))).toThrow();
  });

  it("キーワード検索でLIKEのワイルドカードを文字として扱う", () => {
    expect(containing("100%_\\")).toBe("%100\\%\\_\\\\%");
  });
});

describe("お知らせ画面", () => {
  const item: NoticeListItem = {
    id: noticeId, title: "<b>題名</b>", category: { code: "general", name: "お知らせ（仮）" },
    originKind: "alumni", author: { userId: "author-1", displayName: "あおい" },
    firstPublishedAt: "2026-11-20T15:30:00.000Z", updatedAt: "2026-11-21T00:00:00.000Z",
  };
  const publicNotice: PublicNotice = {
    id: noticeId, content: { title: "<img src=x>", body: "<script>alert(1)</script>", categoryCode: "general" },
    category: item.category, originKind: "alumni", author: item.author,
    firstPublishedAt: item.firstPublishedAt, updatedAt: item.updatedAt,
  };
  const managed: ManagedContent = {
    id: noticeId, version: 3, originKind: "alumni", author: item.author, publicationState: "hidden",
    publicContent: { title: "非表示題名", body: "本人用本文", categoryCode: "general" },
    pendingRequest: null, deletedContent: null, deletedAt: null, retentionExpiresAt: null, holdingState: null,
    capabilities: { ...noCapabilities, canDelete: true },
  };

  it("一覧に本文を出さず、検索欄・件数・ページ送りを正しく表示する", () => {
    const form = renderToStaticMarkup(createElement(NoticeSearchForm, { q: "行事" }));
    expect(form).toContain('for="notice-q"');
    expect(form).toContain('value="行事"');
    expect(form).toContain("条件をクリア");
    const html = renderToStaticMarkup(createElement(NoticeResults, {
      items: [item, ...Array.from({ length: 19 }, (_, index) => ({ ...item, id: `other-${index}`, title: "別の題名" }))],
      page: { limit: 20, hasMore: true, nextCursor: "cursor", totalCount: 21 },
      filtered: true, pageNumber: 1, listSearch: "q=x", firstPageHref: "/notices?q=x",
      prevPageHref: null, nextPageHref: "/notices?q=x&cursor=cursor",
    }));
    expect(html).toContain("21</span>件");
    expect(html).toContain("&lt;b&gt;題名&lt;/b&gt;");
    expect(html).toContain(`href="/notices/${noticeId}?q=x"`);
    expect(html).toContain('href="/notices?q=x&amp;cursor=cursor"');
    expect(html).not.toContain("本文");
  });

  it("プレーンテキストをHTMLとして実行せず、非表示・本人状態を明示する", () => {
    const publicHtml = renderToStaticMarkup(createElement(PublicNoticeDetail, { notice: publicNotice, listHref: "/notices?q=x" }));
    expect(publicHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(publicHtml).not.toContain("<script>");
    expect(publicHtml).toContain('href="/notices?q=x"');
    const managedHtml = renderToStaticMarkup(createElement(ManagedNoticeMain, { notice: managed, title: "非表示題名", retentionDays: 180 }));
    expect(managedHtml).toContain("管理者により非表示");
    expect(managedHtml).toContain("本人用本文");

    // 審査中の編集申請の案内は、今の公開状態に合わせる（非表示中は承認後も非表示が続く。NO-27）。
    const pendingRequest = {
      id: "request-1", resourceId: noticeId, kind: "edit" as const, status: "pending" as const,
      submittedAt: "2026-12-01T00:00:00.000Z", decidedAt: null, version: 1, needsDateCorrection: false,
    };
    const hiddenPending = renderToStaticMarkup(createElement(ManagedNoticeMain, { notice: { ...managed, pendingRequest }, title: "t", retentionDays: 180 }));
    expect(hiddenPending).toContain("管理者が復元するまで公開されません");
    expect(hiddenPending).not.toContain("公開中の本文は変わりません");
    const publicPending = renderToStaticMarkup(createElement(ManagedNoticeMain, {
      notice: { ...managed, publicationState: "public", pendingRequest }, title: "t", retentionDays: 180,
    }));
    expect(publicPending).toContain("承認されるまで、公開中の本文は変わりません");
  });

  it("本人一覧の状態・並び替えと独立した申請詳細へのリンクを示す", () => {
    const filter = renderToStaticMarkup(createElement(MyNoticeFilter, { state: "pending", sort: "updated_desc" }));
    expect(filter).toMatch(/<input[^>]*name="state" checked="" value="pending"/);
    expect(filter).toMatch(/<input[^>]*name="sort" checked="" value="updated_desc"/);
    const history = renderToStaticMarkup(createElement(NoticeRequestHistory, {
      noticeId,
      historyError: false,
      position: new URLSearchParams(),
      requestCursor: "previous",
      nextPageHref: `/me/notices?notice=${noticeId}&requestCursor=cursor`,
      items: [{
        id: "request-1", resourceId: noticeId, kind: "edit", status: "withdrawn", submittedAt: item.updatedAt,
        decidedAt: null, version: 2, needsDateCorrection: false,
      }],
    }));
    expect(history).toContain(`href="/me/notices?notice=${noticeId}&amp;request=request-1&amp;requestCursor=previous"`);
    expect(history).toContain("取り下げ済み");
    expect(history).toContain("申請履歴の続きを表示");
  });

  it("管理者により非表示中のお知らせの編集・再申請では、承認後も非表示が続くことを案内する（NO-27）", () => {
    const content = { title: "題名", body: "本文", categoryCode: "general" as const };
    const common = { cancelHref: "/me/notices", noticeId, expectedVersion: 3, initialContent: content };
    const hiddenEdit = renderToStaticMarkup(createElement(NoticeForm, { ...common, mode: "edit", submission: "review", hidden: true }));
    expect(hiddenEdit).toContain("管理者が復元するまで公開されません");
    expect(hiddenEdit).not.toContain("今公開している内容がそのまま表示されます");
    const publicEdit = renderToStaticMarkup(createElement(NoticeForm, { ...common, mode: "edit", submission: "review", hidden: false }));
    expect(publicEdit).toContain("今公開している内容がそのまま表示されます");
    const hiddenResubmit = renderToStaticMarkup(createElement(NoticeForm, {
      ...common, mode: "resubmit", submission: "review", requestId: "request-1", requestKind: "edit", hidden: true,
    }));
    expect(hiddenResubmit).toContain("管理者が復元するまで公開されません");
    expect(hiddenResubmit).not.toContain("承認されると公開されます");
    const newResubmit = renderToStaticMarkup(createElement(NoticeForm, {
      ...common, mode: "resubmit", submission: "review", requestId: "request-1", requestKind: "new", hidden: false,
    }));
    expect(newResubmit).toContain("承認されると公開されます");
  });
});
