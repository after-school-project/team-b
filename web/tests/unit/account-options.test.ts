import { describe, expect, it } from "vitest";
import { academicYear, accountYearRanges, isDepartment } from "../../src/admin/account-options";

describe("アカウント発行の選択肢", () => {
  it.each([
    ["2026-12-24T00:00:00+09:00", 2026],
    ["2027-03-31T23:59:59.999+09:00", 2026],
    ["2027-04-01T00:00:00+09:00", 2027],
    // 日本時間では年が明けているが、UTCでは前年。
    ["2027-01-01T00:00:00+09:00", 2026],
  ])("年度は日本時間の4月に切り替わる：%s", (date, expected) => {
    expect(academicYear(new Date(date))).toBe(expected);
  });

  it("入学は来年度まで、卒業は4年度先まで選べる", () => {
    expect(accountYearRanges(new Date("2026-12-24T00:00:00+09:00"))).toEqual({
      entryYear: { min: 2023, max: 2027 }, graduationYear: { min: 2024, max: 2030 },
    });
  });

  it("学科は2つだけを受け付ける", () => {
    expect(["高度専門士情報科", "情報技術科", "情報技術科 ", ""].map(isDepartment)).toEqual([true, true, false, false]);
  });
});
