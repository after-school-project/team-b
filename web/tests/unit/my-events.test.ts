import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/api/response";
import { myEventEditHref, myEventHref, myEventListPosition } from "../../src/app/events/my-event-links";
import { needsDateCorrection, parseMyEventQuery } from "../../src/events/my-events";

describe("本人イベント一覧の条件（API-EV-05）", () => {
  it("既定は state=all・sort=created_desc で、キーワードを受け付けない", () => {
    expect(parseMyEventQuery(new URL("http://app/me/events"))).toMatchObject({ state: "all", sort: "created_desc" });
    for (const state of ["pending", "rejected", "withdrawn", "scheduled", "ended", "cancelled"]) {
      expect(parseMyEventQuery(new URL(`http://app/me/events?state=${state}&sort=starts_asc`)))
        .toMatchObject({ state, sort: "starts_asc" });
    }
    for (const search of ["state=public", "state=approved", "sort=updated_desc", "q=説明会"]) {
      expect(() => parseMyEventQuery(new URL(`http://app/me/events?${search}`))).toThrow(ApiError);
    }
  });
});

describe("要開催日修正（needsDateCorrection）", () => {
  const now = new Date("2026-11-30T15:00:00.000Z"); // 2026-12-01 00:00 JST
  const yesterday = new Date("2026-11-30T14:59:59.999Z"); // 2026-11-30 23:59:59.999 JST
  const today = new Date("2026-11-30T15:00:00.000Z");

  it("審査待ちの新規申請で、開始日（JST）が当日より前のときだけ true", () => {
    expect(needsDateCorrection({ requestKind: "new", status: "pending" }, yesterday, now)).toBe(true);
    expect(needsDateCorrection({ requestKind: "new", status: "pending" }, today, now)).toBe(false);
  });

  it("編集申請と、審査待ち以外の新規申請は false", () => {
    expect(needsDateCorrection({ requestKind: "edit", status: "pending" }, yesterday, now)).toBe(false);
    for (const status of ["approved", "rejected", "withdrawn"] as const) {
      expect(needsDateCorrection({ requestKind: "new", status }, yesterday, now)).toBe(false);
    }
  });
});

describe("EV-04・EV-05 の URL", () => {
  const eventId = "11111111-1111-4111-8111-111111111111";
  const requestId = "22222222-2222-4222-8222-222222222222";

  it("一覧条件を引き継ぎ、設計書の ?event=&request= の形にする", () => {
    const position = myEventListPosition({ state: "pending", sort: "starts_asc", cursor: "c", event: eventId, extra: "x" });
    expect(position.toString()).toBe("state=pending&sort=starts_asc&cursor=c");
    expect(myEventHref()).toBe("/me/events");
    expect(myEventHref({ eventId, requestId })).toBe(`/me/events?event=${eventId}&request=${requestId}`);
    expect(myEventHref({ eventId }, position)).toBe(`/me/events?state=pending&sort=starts_asc&cursor=c&event=${eventId}`);
  });

  it("編集画面（EV-03）の URL にも一覧条件を引き継ぐ", () => {
    const position = myEventListPosition({ state: "scheduled", sort: "starts_asc" });
    expect(myEventEditHref(eventId)).toBe(`/me/events/${eventId}/edit`);
    expect(myEventEditHref(eventId, position)).toBe(`/me/events/${eventId}/edit?state=scheduled&sort=starts_asc`);
  });

  it("申請を指定した編集画面（申請中修正・再申請）は ?request= を付ける", () => {
    const position = myEventListPosition({ state: "pending" });
    expect(myEventEditHref(eventId, position, requestId)).toBe(`/me/events/${eventId}/edit?state=pending&request=${requestId}`);
    expect(myEventEditHref(eventId, undefined, requestId)).toBe(`/me/events/${eventId}/edit?request=${requestId}`);
  });

  it("配列や空の値は一覧条件に含めない", () => {
    expect(myEventListPosition({ state: ["all", "pending"], sort: "" }).toString()).toBe("");
  });
});
