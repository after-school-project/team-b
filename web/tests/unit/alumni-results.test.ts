import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AlumniResults } from "@/app/alumni/alumni-results";
import type { PublicProfile } from "@/profile/public-profile";

/** 卒業生検索（GE-04）の結果表示（#8 ④）。 */
describe("卒業生検索の結果表示", () => {
  const profile: PublicProfile = {
    userId: "user-1", state: "public", baseRole: "alumni", isGraduating: false,
    fields: { displayName: "あおい", department: "IT学科（架空）", entryYear: null, graduationYear: 2026, optionalFields: {} },
    capabilities: { canReport: true },
  };
  const render = (props: {
    items?: PublicProfile[]; totalCount: number; pageNumber?: number; prevPageHref?: string | null; nextPageHref?: string | null;
  }) =>
    renderToStaticMarkup(createElement(AlumniResults, {
      items: props.items ?? [],
      page: { limit: 20, hasMore: Boolean(props.nextPageHref), nextCursor: null, totalCount: props.totalCount },
      pageNumber: props.pageNumber ?? 1,
      firstPageHref: "/alumni?q=%E3%81%82",
      prevPageHref: props.prevPageHref ?? null,
      nextPageHref: props.nextPageHref ?? null,
    }));

  it("該当者がいなければ、0件の案内を表示する", () => {
    const html = render({ totalCount: 0 });
    expect(html).toContain("0</span>件");
    expect(html).toContain("条件に合う卒業生・卒業予定者はいません。");
    expect(html).not.toContain("最初のページを表示");
  });

  it("ページ送りの途中で該当者が残ったまま続きが空になったら、「いません」とせず、条件を保って先頭へ戻る導線を示す", () => {
    const html = render({ totalCount: 1, pageNumber: 2 });
    expect(html).toContain("1</span>件");
    expect(html).not.toContain("条件に合う卒業生・卒業予定者はいません。");
    expect(html).toContain("検索結果が変わったため");
    expect(html).toContain('href="/alumni?q=%E3%81%82"');
  });

  it("ページ送りの途中で該当者がいなくなったら、0件の案内と先頭へ戻る導線を示す", () => {
    const html = render({ totalCount: 0, pageNumber: 2 });
    expect(html).toContain("条件に合う卒業生・卒業予定者はいません。");
    expect(html).not.toContain("検索結果が変わったため");
    expect(html).toContain("最初のページを表示");
  });

  it("結果がある場合はプロフィールへのリンクと、条件を保ったページ送り（全件数と今の範囲・前へ・次へ）を示す（AC-08）", () => {
    const items = Array.from({ length: 20 }, (_, index) => ({ ...profile, userId: `user-${index + 1}` }));
    const html = render({
      items, totalCount: 45, pageNumber: 2, prevPageHref: "/alumni?q=%E3%81%82",
      nextPageHref: "/alumni?q=%E3%81%82&cursor=next&prev=c1",
    });
    expect(html).toContain('href="/users/user-1"');
    expect(html).toContain('aria-label="検索結果のページ"');
    expect(html).toContain("全45件中 21〜40件目");
    expect(html).toContain('rel="prev" href="/alumni?q=%E3%81%82"');
    expect(html).toContain('rel="next" href="/alumni?q=%E3%81%82&amp;cursor=next&amp;prev=c1"');
    expect(html).not.toContain("最初のページを表示");
    // 1ページに収まるときは、ページ送りを出さない。
    expect(render({ items: [profile], totalCount: 1 })).not.toContain("検索結果のページ");
  });
});
