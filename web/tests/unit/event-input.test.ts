import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/api/response";
import { assertStartsTodayOrLater, createEventInput, reviseEventInput } from "../../src/events/event-input";

const base = {
  title: "  説明会  ",
  description: "本文\r\n2行目",
  startsAt: "2026-12-01T10:00:00+09:00",
  format: "in_person",
  venue: "体育館",
};

function issues(value: unknown) {
  const result = createEventInput.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path.join("."), code: issue.code }));
}

describe("EventContent の入力検証", () => {
  it("日時を UTC にそろえ、省略した任意項目を null として扱う", () => {
    expect(createEventInput.parse(base)).toEqual({
      title: "説明会",
      description: "本文\n2行目",
      startsAt: "2026-12-01T01:00:00.000Z",
      endsAt: null,
      format: "in_person",
      venue: "体育館",
      participationInfo: null,
      externalUrl: null,
    });
  });

  it("形式ごとに会場・参加方法を必須にする", () => {
    expect(issues({ ...base, venue: null })).toEqual([{ path: "venue", code: "custom" }]);
    expect(issues({ ...base, format: "online", venue: null })).toEqual([{ path: "participationInfo", code: "custom" }]);
    expect(issues({ ...base, format: "hybrid", venue: undefined })).toEqual([
      { path: "venue", code: "custom" }, { path: "participationInfo", code: "custom" },
    ]);
    expect(issues({ ...base, format: "hybrid", participationInfo: "URLは前日に案内" })).toEqual([]);
    expect(issues({ ...base, venue: "   " })).not.toEqual([]);
    expect(issues({ ...base, venue: "あ".repeat(2001) })).not.toEqual([]);
    expect(issues({ ...base, format: "offline" })).not.toEqual([]);
  });

  it("タイムゾーンのない日時・日付だけの日時を拒否し、終了日時は開始日時より後に限る", () => {
    expect(issues({ ...base, startsAt: "2026-12-01T10:00:00" })).not.toEqual([]);
    expect(issues({ ...base, startsAt: "2026-12-01" })).not.toEqual([]);
    expect(issues({ ...base, endsAt: "2026-12-01T01:00:00Z" })).toEqual([{ path: "endsAt", code: "custom" }]);
    expect(issues({ ...base, endsAt: "2026-12-01T00:59:59Z" })).toEqual([{ path: "endsAt", code: "custom" }]);
    expect(issues({ ...base, endsAt: "2026-12-01T01:00:01Z" })).toEqual([]);
  });

  it("外部URLは HTTP／HTTPS の2,048文字以内だけを受け付ける", () => {
    expect(issues({ ...base, externalUrl: "https://example.test/apply" })).toEqual([]);
    expect(issues({ ...base, externalUrl: "http://example.test/" })).toEqual([]);
    for (const externalUrl of [
      "javascript:alert(1)", "ftp://example.test/", "example.test", " https://example.test/", "",
      // URL の解析では取り除かれるが、そのまま保存すると失敗する・解析結果と変わる文字。
      "https://example.test/\0", "https://exa\0mple.test/", "https://example.test/\uD800", "https://example.test/a\tb",
      "https://example.test/\u001f", "https://example.test/\u007f",
    ]) {
      expect(issues({ ...base, externalUrl })).toEqual([{ path: "externalUrl", code: "custom" }]);
    }
    const prefix = "https://example.test/";
    expect(issues({ ...base, externalUrl: prefix + "a".repeat(2048 - prefix.length) })).toEqual([]);
    expect(issues({ ...base, externalUrl: prefix + "a".repeat(2049 - prefix.length) })).not.toEqual([]);
  });

  it("未定義の項目と、編集での版番号の欠落を拒否する", () => {
    expect(issues({ ...base, authorId: "x" })).toEqual([{ path: "", code: "unrecognized_keys" }]);
    expect(reviseEventInput.safeParse({ content: base }).success).toBe(false);
    expect(reviseEventInput.safeParse({ expectedVersion: 0, content: base }).success).toBe(false);
    expect(reviseEventInput.parse({ expectedVersion: 3, content: base }).expectedVersion).toBe(3);
  });
});

describe("新規申請の開始日（JST）", () => {
  const now = new Date("2026-11-30T14:59:59.999Z"); // 2026-11-30 23:59:59.999 JST

  function rejects(startsAt: string) {
    try {
      assertStartsTodayOrLater({ startsAt }, now);
      return null;
    } catch (error) {
      return error instanceof ApiError ? { code: error.code, fields: error.options.fields } : error;
    }
  }

  it("当日の開始時刻が過ぎていても許可し、前日以前は422にする", () => {
    expect(rejects("2026-11-29T15:00:00.000Z")).toBeNull(); // 当日 00:00 JST
    expect(rejects("2026-11-30T15:00:00.000Z")).toBeNull(); // 翌日 00:00 JST
    expect(rejects("2026-11-29T14:59:59.999Z")).toEqual({
      code: "VALIDATION_FAILED",
      fields: [{ path: "startsAt", code: "starts_before_today", message: "開始日は今日以降の日付にしてください。" }],
    });
  });

  it("翌日 00:00 JST の境界では前日を過去として扱う", () => {
    const nextDay = new Date("2026-11-30T15:00:00.000Z");
    expect(() => assertStartsTodayOrLater({ startsAt: "2026-11-30T14:59:59.999Z" }, nextDay)).toThrow(ApiError);
    expect(() => assertStartsTodayOrLater({ startsAt: "2026-11-30T15:00:00.000Z" }, nextDay)).not.toThrow();
  });
});
