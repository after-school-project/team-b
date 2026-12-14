import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { cursorPageHrefs, readCursorPosition } from "@/app/cursor-pages";
import { QuestionDetail } from "@/app/questions/[questionId]/question-detail";
import { hasQuestionFilter, keywordError, readQuestionParams, type QuestionFilterValues } from "@/app/questions/question-filters";
import { QuestionResults } from "@/app/questions/question-results";
import { QuestionSearchForm } from "@/app/questions/question-search-form";
import { noCapabilities } from "@/auth/capabilities";
import type { QuestionListItem, QuestionView } from "@/qa/questions";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

/** Q&A一覧・検索（QA-01）と質問の詳細（QA-02）の表示（#9 ①③）。 */
describe("Q&A一覧の条件", () => {
  it("空欄は指定なしとし、同名の複数指定は形式の誤りとして扱う", () => {
    const { values, filters, query, position, malformed } =
      readQuestionParams({ q: " ", category: "career", resolution: "", cursor: "c", prev: "b", other: "x" });
    expect(values).toEqual({ q: " ", category: "career", resolution: "" });
    expect(filters.toString()).toBe("category=career");
    expect(query.toString()).toBe("category=career&cursor=c");
    expect(position).toEqual({ cursor: "c", previous: ["b"], page: 3 });
    expect(malformed).toBe(false);
    expect(readQuestionParams({ q: ["a", "b"] }).malformed).toBe(true);
    expect(readQuestionParams({ cursor: ["a", "b"] }).malformed).toBe(true);
  });

  it("「すべて」と空欄は、条件の指定として扱わない", () => {
    for (const values of [{}, { q: " ", category: "", resolution: "all" }] as QuestionFilterValues[]) expect(hasQuestionFilter(values)).toBe(false);
    for (const values of [{ q: "a" }, { category: "chat" }, { resolution: "open" }] as QuestionFilterValues[]) {
      expect(hasQuestionFilter(values)).toBe(true);
    }
  });

  it("キーワードはAPIと同じくコードポイントの100文字まで受け付ける", () => {
    for (const value of [undefined, "", "  ", ` ${"𠮷".repeat(100)} `]) expect(keywordError(value)).toBeUndefined();
    expect(keywordError("𠮷".repeat(101))).toBe("キーワードは100文字以内で入力してください。");
    expect(keywordError("NUL\0")).toBe("キーワードに使えない文字が含まれています。");
  });
});

describe("Q&A一覧の検索フォーム", () => {
  const categories = [{ code: "career", name: "就職・キャリア" }, { code: "chat", name: "雑談" }];
  const render = (values: QuestionFilterValues) =>
    renderToStaticMarkup(createElement(QuestionSearchForm, { categories, values, keywordError: keywordError(values.q) }));

  it("適用中の条件をピル型の選択肢で選んだ状態にし、送る値は置き換える前と同じにする", () => {
    const html = render({ q: "就活", category: "chat", resolution: "open" });
    expect(html).toContain('value="就活"');
    expect(html).toMatch(/name="category" checked="" value="chat"/);
    expect(html).toMatch(/name="resolution" checked="" value="open"/);
    expect(html).toContain('for="question-q"');
    expect(html).toContain('id="question-q"');
    for (const legend of ["カテゴリー", "解決状態"]) expect(html).toContain(legend);
    // 絞り込みの見出しに現在の条件を示す。
    expect(html).toContain("雑談・未解決");
    expect(html).not.toContain("aria-invalid");
    expect(html).not.toContain('role="alert"');
    const empty = render({});
    expect(empty).toMatch(/name="category" checked="" value=""/);
    expect(empty).toMatch(/name="resolution" checked="" value="all"/);
    expect(empty).toContain("すべてのカテゴリー・すべての状態");
  });

  it("キーワードの誤りを欄の近くとフォーム上部で案内し、入力した内容を保つ", () => {
    const html = render({ q: "あ".repeat(101) });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="question-q-error question-q-help"');
    expect(html).toContain("検索条件を確認してください。（1件）");
    expect(html).toContain(`value="${"あ".repeat(101)}"`);
  });
});

describe("Q&A一覧の結果", () => {
  const item: QuestionListItem = {
    id: "0b6f2c1e-5d4a-4c3b-9a8f-7e6d5c4b3a21", title: "<b>題名</b>", category: { code: "chat", name: "雑談" },
    author: { userId: "user-1", displayName: "はる" }, resolution: "open", responseCount: 3,
    createdAt: "2026-11-20T15:30:00.000Z", updatedAt: "2026-11-20T15:30:00.000Z",
  };
  const render = (props: {
    items?: QuestionListItem[]; totalCount: number; filtered?: boolean; pageNumber?: number;
    prevPageHref?: string | null; nextPageHref?: string | null;
  }) =>
    renderToStaticMarkup(createElement(QuestionResults, {
      items: props.items ?? [],
      page: { limit: 20, hasMore: Boolean(props.nextPageHref), nextCursor: null, totalCount: props.totalCount },
      filtered: props.filtered ?? false, pageNumber: props.pageNumber ?? 1,
      firstPageHref: "/questions?category=chat", prevPageHref: props.prevPageHref ?? null, nextPageHref: props.nextPageHref ?? null,
    }));
  const many = (count: number) => Array.from({ length: count }, (_, index) => ({ ...item, id: `${item.id.slice(0, -2)}${String(index).padStart(2, "0")}` }));

  it("カテゴリー・状態のラベル・題名・投稿者・日本時間の日時・件数を表示する", () => {
    const html = render({ items: [item], totalCount: 1 });
    for (const text of ["雑談", "未解決", "&lt;b&gt;題名&lt;/b&gt;", "はる", "2026/11/21 0:30", "回答・コメント 3件", `href="/questions/${item.id}"`]) {
      expect(html).toContain(text);
    }
    expect(render({ items: [{ ...item, resolution: "resolved" }], totalCount: 1 })).toContain("解決済み");
  });

  it("0件の案内を、条件の有無とページ送りの途中かどうかで分ける", () => {
    expect(render({ totalCount: 0 })).toContain("まだ質問はありません。");
    expect(render({ totalCount: 0, filtered: true })).toContain("条件に合う質問はありません。");
    const changed = render({ totalCount: 2, pageNumber: 2, prevPageHref: "/questions?category=chat" });
    expect(changed).toContain("一覧が変わったため");
    expect(changed).toContain('href="/questions?category=chat"');
    expect(changed).not.toContain("まだ質問はありません。");
  });

  it("件数の範囲・今の位置と「前へ」「次へ」のページ送りを、結果が1ページを超えるときだけ表示する", () => {
    const html = render({ items: many(20), totalCount: 41, pageNumber: 2, prevPageHref: "/questions?category=chat",
      nextPageHref: "/questions?category=chat&cursor=c3&prev=c2" });
    for (const text of ["全41件中 21〜40件目", "2 / 3", "3ページ中2ページ目", "前へ", "（1〜20件目）", "次へ", "（41〜41件目）"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('href="/questions?category=chat&amp;cursor=c3&amp;prev=c2"');
    expect(html).toContain('aria-label="質問一覧のページ"');
    expect(html).not.toContain("最初のページを表示");
    expect(render({ items: [item], totalCount: 1 })).not.toContain("質問一覧のページ");
  });

  it("結果の見出しにフォーカスを移せるようにし、件数を示す", () => {
    expect(render({ items: [item], totalCount: 1 })).toMatch(/<h2 id="question-results"[^>]*tabindex="-1"[^>]*>質問 <span[^>]*>1<\/span>件<\/h2>/);
  });
});

describe("一覧のページ送りの URL（カーソル方式）", () => {
  const filters = new URLSearchParams({ q: "就活" });

  it("前のページのカーソルの数から今のページを決め、前後のページの URL を作る", () => {
    const first = readCursorPosition({});
    expect(first).toEqual({ position: { cursor: undefined, previous: [], page: 1 }, malformed: false });
    expect(cursorPageHrefs("/questions", filters, first.position, "c2")).toEqual({
      firstHref: "/questions?q=%E5%B0%B1%E6%B4%BB", currentHref: "/questions?q=%E5%B0%B1%E6%B4%BB",
      prevHref: null, nextHref: "/questions?q=%E5%B0%B1%E6%B4%BB&cursor=c2",
    });
    const second = readCursorPosition({ cursor: "c2" }).position;
    expect(second.page).toBe(2);
    expect(cursorPageHrefs("/questions", new URLSearchParams(), second, "c3")).toMatchObject({
      prevHref: "/questions", nextHref: "/questions?cursor=c3&prev=c2",
    });
    const fourth = readCursorPosition({ cursor: "c4", prev: "c2,c3" }).position;
    expect(fourth.page).toBe(4);
    expect(cursorPageHrefs("/questions", new URLSearchParams(), fourth, null)).toEqual({
      firstHref: "/questions", currentHref: "/questions?cursor=c4&prev=c2%2Cc3",
      prevHref: "/questions?cursor=c3&prev=c2", nextHref: null,
    });
  });

  it("お知らせの一覧（legacyCursorOnly）だけ、cursor だけの URL を何ページ目か分からない旧形式として続きを読み進める", () => {
    const options = { legacyCursorOnly: true };
    const legacy = readCursorPosition({ cursor: "c41" }, options);
    expect(legacy).toEqual({ position: { cursor: "c41", previous: [], page: null }, malformed: false });
    expect(cursorPageHrefs("/notices", filters, legacy.position, "c61", options)).toEqual({
      firstHref: "/notices?q=%E5%B0%B1%E6%B4%BB", currentHref: "/notices?q=%E5%B0%B1%E6%B4%BB&cursor=c41",
      prevHref: null, nextHref: "/notices?q=%E5%B0%B1%E6%B4%BB&cursor=c61",
    });
    // 2ページ目は page=2 を付けるため、旧形式の URL と区別できる。3ページ目からは prev があるので付けない。
    const first = readCursorPosition({}, options).position;
    expect(cursorPageHrefs("/notices", filters, first, "c2", options).nextHref).toBe("/notices?q=%E5%B0%B1%E6%B4%BB&cursor=c2&page=2");
    const second = readCursorPosition({ cursor: "c2", page: "2" }, options).position;
    expect(second.page).toBe(2);
    expect(cursorPageHrefs("/notices", filters, second, "c3", options)).toMatchObject({
      prevHref: "/notices?q=%E5%B0%B1%E6%B4%BB", nextHref: "/notices?q=%E5%B0%B1%E6%B4%BB&cursor=c3&prev=c2",
    });
    expect(cursorPageHrefs("/notices", filters, readCursorPosition({ cursor: "c3", prev: "c2" }, options).position, null, options).prevHref)
      .toBe("/notices?q=%E5%B0%B1%E6%B4%BB&cursor=c2&page=2");

    // ほかの一覧は、今までどおり cursor だけの URL を2ページ目とする（既存のリンク・ブックマークを保つ）。
    const kept = readCursorPosition({ cursor: "c2" }).position;
    expect(kept.page).toBe(2);
    expect(cursorPageHrefs("/questions", filters, kept, "c3")).toMatchObject({
      prevHref: "/questions?q=%E5%B0%B1%E6%B4%BB", nextHref: "/questions?q=%E5%B0%B1%E6%B4%BB&cursor=c3&prev=c2",
    });
  });

  it("カーソルのない prev・空のカーソル・同名の複数指定は形式の誤りとする", () => {
    for (const params of [{ prev: "c2" }, { cursor: "c3", prev: "c2," }, { cursor: ["a", "b"] }, { cursor: "c", prev: ["a", "b"] }]) {
      expect(readCursorPosition(params).malformed).toBe(true);
    }
  });

  it("URL に残す前のページのカーソルは直近の20ページ分までにし、切り詰めた後はページ番号を page で持つ", () => {
    const cursors = Array.from({ length: 30 }, (_, index) => `c${index + 2}`);
    // 22ページ目（prev に c2〜c21 の20個）から次へ進むと、最も古い c2 を外し、page=23 を付ける。
    const twentySecond = readCursorPosition({ cursor: "c22", prev: cursors.slice(0, 20).join(",") }).position;
    expect(twentySecond.page).toBe(22);
    const next = new URL(cursorPageHrefs("/questions", filters, twentySecond, "c23").nextHref!, "http://app");
    expect(next.searchParams.get("cursor")).toBe("c23");
    expect(next.searchParams.get("prev")!.split(",")).toEqual(cursors.slice(1, 21));
    expect(next.searchParams.get("page")).toBe("23");

    // 切り詰めた位置からは、残っているカーソルの分だけ「前へ」で戻れる。
    const twentyThird = readCursorPosition(Object.fromEntries(next.searchParams)).position;
    expect(twentyThird).toEqual({ cursor: "c23", previous: cursors.slice(1, 21), page: 23 });
    const back = new URL(cursorPageHrefs("/questions", filters, twentyThird, "c24").prevHref!, "http://app");
    expect(back.searchParams.get("cursor")).toBe("c22");
    expect(back.searchParams.get("page")).toBe("22");
    expect(back.searchParams.get("prev")!.split(",")).toEqual(cursors.slice(1, 20));

    // 残っているカーソルを使い切ったページは、前のページのリンク先を持たない（Pager が「最初のページへ」を出す）。
    const lost = readCursorPosition({ cursor: "c5", page: "5" }).position;
    expect(lost).toEqual({ cursor: "c5", previous: [], page: 5 });
    expect(cursorPageHrefs("/questions", filters, lost, "c6")).toMatchObject({
      prevHref: null, firstHref: "/questions?q=%E5%B0%B1%E6%B4%BB",
      currentHref: "/questions?q=%E5%B0%B1%E6%B4%BB&cursor=c5&page=5",
      nextHref: "/questions?q=%E5%B0%B1%E6%B4%BB&cursor=c6&prev=c5&page=6",
    });

    // 何ページ進んでも URL は約2KBに収まる（カーソルは現行と同じ約100文字で数える）。
    let position = readCursorPosition({}).position;
    for (let page = 1; page < 200; page += 1) {
      const href = cursorPageHrefs("/questions", filters, position, `${"x".repeat(56)}.${"y".repeat(43)}${page}`).nextHref!;
      expect(href.length).toBeLessThan(2600);
      position = readCursorPosition(Object.fromEntries(new URL(href, "http://app").searchParams)).position;
    }
    expect(position.page).toBe(200);
  });

  it("page は cursor と一緒にだけ使い、prev の数と合わない値や整数でない値は形式の誤りとする", () => {
    for (const params of [
      { page: "3" }, { cursor: "c", page: "1" }, { cursor: "c", prev: "a,b", page: "3" }, { cursor: "c", page: "2.5" },
      { cursor: "c", page: "02" }, { cursor: "c", page: ["3", "4"] }, { cursor: "c", prev: Array(21).fill("a").join(",") },
    ]) {
      expect(readCursorPosition(params).malformed, JSON.stringify(params)).toBe(true);
    }
    expect(readCursorPosition({ cursor: "c", prev: "a,b", page: "4" })).toEqual({
      position: { cursor: "c", previous: ["a", "b"], page: 4 }, malformed: false,
    });
  });
});

describe("質問の詳細", () => {
  const shown: QuestionView = {
    id: "q", publicationState: "public", content: { title: "題名", bodyMarkdown: "# 見出し\n\n**強調** <b>生HTML</b>", category: { code: "chat", name: "雑談" } },
    author: { userId: "a b", displayName: "はる" }, resolution: "resolved", version: 1,
    createdAt: "2026-11-20T15:30:00.000Z", updatedAt: "2026-11-20T15:30:00.000Z", capabilities: { ...noCapabilities },
  };
  const withheld = (publicationState: "hidden" | "deleted"): QuestionView => ({
    id: "q", publicationState, content: null, author: null, resolution: null, version: null, createdAt: null, updatedAt: null,
    capabilities: { ...noCapabilities },
  });
  const render = (question: QuestionView) => renderToStaticMarkup(createElement(QuestionDetail, { question, responseCount: 3 }));

  it("本文を制限Markdownとして、題名の下の見出し階層で表示する", () => {
    const html = render(shown);
    expect(html).toMatch(/<h1[^>]*>題名<\/h1>/);
    expect(html).toContain("<h2>見出し</h2>");
    expect(html).toContain("<strong>強調</strong>");
    expect(html).not.toContain("<b>");
    for (const text of ["解決済み", "雑談", 'href="/users/a%20b"', "2026/11/21 0:30", "質問者", "件の回答・コメント"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("非表示");
  });

  it("本人・管理者に表示する強制非表示の質問では、非表示中であることを示す", () => {
    expect(render({ ...shown, publicationState: "hidden" })).toContain("この質問は管理者により非表示になっています。");
  });

  it("削除済み・閲覧できない質問は、状態の案内だけを表示する", () => {
    expect(render(withheld("deleted"))).toContain("この質問は削除されました。");
    expect(render(withheld("hidden"))).toContain("この質問は現在表示できません。");
    for (const state of ["deleted", "hidden"] as const) expect(render(withheld(state))).not.toMatch(/解決|<time|<a /);
  });
});
