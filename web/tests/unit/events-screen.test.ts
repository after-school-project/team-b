import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EventFacts, formatEventEnd } from "../../src/app/events/event-parts";
import { EventForm } from "../../src/app/events/event-form";
import { EventResults } from "../../src/app/events/event-results";
import { EventSearchForm } from "../../src/app/events/event-search-form";
import { MyEventFilter } from "../../src/app/me/events/my-event-filter";
import { EventRequestHistory } from "../../src/app/me/events/my-event-parts";
import type { EventContent } from "../../src/events/event-detail";
import type { EventListItem } from "../../src/events/event-list";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

const eventId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";

const content: EventContent = {
  title: "<b>説明会</b>",
  description: "<script>alert(1)</script>",
  startsAt: "2026-12-18T09:30:00.000Z", // 2026-12-18 18:30 JST
  endsAt: "2026-12-18T11:30:00.000Z",
  format: "hybrid",
  venue: "講堂",
  participationInfo: "配信URLは前日に案内します。",
  externalUrl: "https://example.com/apply",
};

describe("イベントの画面（EV-01〜05）", () => {
  it("一覧の行は開始時刻・状態のラベル・詳細へのリンク（一覧の位置付き）を示し、ページ送りを出す", () => {
    const item: EventListItem = {
      id: eventId, title: "<b>交流会</b>", startsAt: content.startsAt, effectiveEndsAt: content.endsAt!,
      format: "online", holdingState: "cancelled", originKind: "alumni", createdAt: "2026-12-01T00:00:00.000Z",
    };
    const html = renderToStaticMarkup(createElement(EventResults, {
      items: [item, ...Array.from({ length: 19 }, (_, index) => ({ ...item, id: `other-${index}`, title: "別のイベント" }))],
      page: { limit: 20, hasMore: true, nextCursor: "cursor", totalCount: 21 },
      filtered: true, pageNumber: 1, listSearch: "q=x", firstPageHref: "/events?q=x",
      prevPageHref: null, nextPageHref: "/events?q=x&cursor=cursor&page=2",
    }));
    expect(html).toContain("検索結果");
    expect(html).toContain("21</span>件");
    expect(html).toContain("&lt;b&gt;交流会&lt;/b&gt;");
    expect(html).toContain(`href="/events/${eventId}?q=x"`);
    expect(html).toContain("開催中止");
    expect(html).toContain("オンライン");
    expect(html).toContain("18:30開始");
    expect(html).toContain('href="/events?q=x&amp;cursor=cursor&amp;page=2"');
  });

  it("検索欄は値と条件のクリアを示し、絞り込みは今の条件の選択肢を選んでいる", () => {
    const form = renderToStaticMarkup(createElement(EventSearchForm, { q: "行事", state: "ended", sort: "starts_asc", showClear: true }));
    expect(form).toContain('for="event-q"');
    expect(form).toContain('value="行事"');
    expect(form).toMatch(/<input[^>]*name="state" checked="" value="ended"/);
    expect(form).toMatch(/<input[^>]*name="sort" checked="" value="starts_asc"/);
    expect(form).toContain("条件をクリア");

    const filter = renderToStaticMarkup(createElement(MyEventFilter, { state: "rejected", sort: "created_desc" }));
    expect(filter).toMatch(/<input[^>]*name="state" checked="" value="rejected"/);
    expect(filter).toContain("却下・登録日時が新しい順");
  });

  it("開催情報はプレーンテキストとして表示し、終了日時を <time> で示す。終了・中止では外部リンクに注意を添える", () => {
    const html = renderToStaticMarkup(createElement(EventFacts, { content, holdingState: "scheduled" }));
    expect(html).not.toContain("<script>");
    expect(html).toContain("2026年12月18日(金)");
    expect(html).toContain('<time dateTime="2026-12-18T11:30:00.000Z">20:30</time>');
    expect(html).toContain("講堂");
    expect(html).toContain("配信URLは前日に案内します。");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("開催終了のイベントです。");
    expect(renderToStaticMarkup(createElement(EventFacts, { content: { ...content, endsAt: null }, holdingState: "scheduled" })))
      .toContain("終了時刻の指定なし（開始日の終わりまで）");
    expect(renderToStaticMarkup(createElement(EventFacts, { content, holdingState: "ended" }))).toContain("開催終了のイベントです。");
    // 終了が別の日なら日付も示す。
    expect(formatEventEnd({ startsAt: content.startsAt, endsAt: "2026-12-19T01:00:00.000Z" })).toBe("12月19日(土) 10:00");
  });

  it("申請履歴は一覧の位置を保った申請詳細へのリンクと、続きのページを示す", () => {
    const history = renderToStaticMarkup(createElement(EventRequestHistory, {
      eventId,
      historyError: false,
      position: new URLSearchParams("state=pending"),
      requestCursor: "previous",
      nextPageHref: `/me/events?event=${eventId}&requestCursor=cursor`,
      items: [{
        id: requestId, resourceId: eventId, kind: "new", status: "pending", submittedAt: "2026-12-01T00:00:00.000Z",
        decidedAt: null, version: 1, needsDateCorrection: true,
      }],
    }));
    expect(history).toContain(`href="/me/events?state=pending&amp;event=${eventId}&amp;request=${requestId}&amp;requestCursor=previous"`);
    expect(history).toContain("審査中");
    expect(history).toContain("開催日の修正が必要");
    expect(history).toContain("申請履歴の続きを表示");
  });

  it("作成・編集の流れは送信の種類・申請の種類・非表示の状態に合わせて案内する", () => {
    const create = renderToStaticMarkup(createElement(EventForm, {
      mode: "create", submission: "review", minStartsAt: "2026-12-15T00:00", cancelHref: "/events",
    }));
    expect(create).toContain("公開までの流れ");
    expect(create).toContain("審査の前に開始日が過ぎたときは、開始日を直すまで審査されません。");
    expect(create).toContain('min="2026-12-15T00:00"');

    const common = { cancelHref: "/me/events", eventId, expectedVersion: 3, initialContent: content };
    const hiddenEdit = renderToStaticMarkup(createElement(EventForm, { ...common, mode: "edit", submission: "review", hidden: true }));
    expect(hiddenEdit).toContain("管理者が復元するまで一般の一覧・詳細には表示されません");
    expect(hiddenEdit).not.toContain("今公開している内容がそのまま表示されます");
    const publicEdit = renderToStaticMarkup(createElement(EventForm, { ...common, mode: "edit", submission: "review", hidden: false }));
    expect(publicEdit).toContain("今公開している内容がそのまま表示されます");

    const request = { ...common, requestId, submission: "review" as const };
    const editResubmit = renderToStaticMarkup(createElement(EventForm, { ...request, mode: "resubmit", requestKind: "edit", hidden: false }));
    expect(editResubmit).toContain("承認されると、編集した内容に変わります。");
    expect(editResubmit).not.toContain("承認されると公開されます。");
    const newResubmit = renderToStaticMarkup(createElement(EventForm, { ...request, mode: "resubmit", requestKind: "new", hidden: false }));
    expect(newResubmit).toContain("承認されると公開されます。");

    // 開始日が過ぎた新規申請の修正は、開始日の欄に誤りを示す（開始日 12/18 より後の 12/19 が今日）。
    const late = renderToStaticMarkup(createElement(EventForm, {
      ...request, mode: "modify", requestKind: "new", hidden: false, minStartsAt: "2026-12-19T00:00", needsDateCorrection: true,
    }));
    expect(late).toContain("開始日が過ぎています。開始日を今日以降に修正するまで、この申請は審査されません。");
    expect(late).toContain("開始日は今日以降の日付にしてください。");
    expect(late).toMatch(/id="event-starts-at"[^>]*aria-invalid="true"/);

    // 欄の値が今日以降なら、画面上部の案内は残し、欄の誤りは示さない。
    const corrected = renderToStaticMarkup(createElement(EventForm, {
      ...request, mode: "modify", requestKind: "new", hidden: false, minStartsAt: "2026-12-15T00:00", needsDateCorrection: true,
    }));
    expect(corrected).toContain("開始日が過ぎています。開始日を今日以降に修正するまで、この申請は審査されません。");
    expect(corrected).not.toContain("開始日は今日以降の日付にしてください。");
    expect(corrected).not.toMatch(/id="event-starts-at"[^>]*aria-invalid="true"/);
  });
});
