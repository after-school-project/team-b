import { describe, expect, it } from "vitest";
import { heroLightingAt } from "@/app/home-hero-lighting";

/** 東京時間（UTC+9）の日時。 */
const tokyo = (time: string) => new Date(`2026-12-14T${time}+09:00`);

describe("heroLightingAt（docs/DESIGN.md §4.3）", () => {
  it("東京時間の5:00〜17:59は昼にする", () => {
    expect(heroLightingAt(tokyo("05:00:00"))).toBe("day");
    expect(heroLightingAt(tokyo("12:00:00"))).toBe("day");
    expect(heroLightingAt(tokyo("17:59:59"))).toBe("day");
  });

  it("東京時間の18:00〜翌4:59は夜にする", () => {
    expect(heroLightingAt(tokyo("18:00:00"))).toBe("night");
    expect(heroLightingAt(tokyo("23:59:59"))).toBe("night");
    expect(heroLightingAt(tokyo("00:00:00"))).toBe("night");
    expect(heroLightingAt(tokyo("04:59:59"))).toBe("night");
  });

  it("実行環境のタイムゾーンによらず、東京時間で判定する", () => {
    // UTC 08:59 は東京の17:59、UTC 09:00 は東京の18:00。
    expect(heroLightingAt(new Date("2026-12-14T08:59:00Z"))).toBe("day");
    expect(heroLightingAt(new Date("2026-12-14T09:00:00Z"))).toBe("night");
    // UTC 19:59 は東京の翌4:59、UTC 20:00 は東京の翌5:00。
    expect(heroLightingAt(new Date("2026-12-14T19:59:00Z"))).toBe("night");
    expect(heroLightingAt(new Date("2026-12-14T20:00:00Z"))).toBe("day");
  });
});
