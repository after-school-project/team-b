import { describe, expect, it } from "vitest";
import { htmlDateTime } from "@/app/html-date-time";

describe("htmlDateTime", () => {
  it("マイクロ秒精度の値を、HTML の日時の形式（小数秒3桁まで）に丸める", () => {
    expect(htmlDateTime("2026-12-13T10:00:00.123456Z")).toBe("2026-12-13T10:00:00.123Z");
  });

  it("時差付きの値も UTC の ISO 形式にそろえる", () => {
    expect(htmlDateTime("2026-12-13 19:00:00.5+09")).toBe("2026-12-13T10:00:00.500Z");
    expect(htmlDateTime("2026-12-13T19:00:00+09:00")).toBe("2026-12-13T10:00:00.000Z");
  });
});
