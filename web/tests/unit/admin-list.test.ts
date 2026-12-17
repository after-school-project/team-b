import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/response";
import { adminListHref, readAdminListUrl, selectedOption } from "@/app/admin/admin-list";

const path = "/admin/notices";

describe("管理エリアの一覧の URL", () => {
  it("画面だけの値（view・prev・page）を除いて、検索条件とカーソルを渡す", () => {
    const { apiUrl, page } = readAdminListUrl(path, { view: "publication", state: "hidden", cursor: "c2", page: "2" });
    expect([...apiUrl.searchParams]).toEqual([["state", "hidden"], ["cursor", "c2"]]);
    expect(page).toBe(2);
  });

  it("前後のページのリンクに、絞り込みとタブを残す", () => {
    const { hrefs } = readAdminListUrl(path, { view: "publication", state: "hidden" });
    expect(hrefs("c2")).toMatchObject({
      firstHref: `${path}?view=publication&state=hidden`, prevHref: null,
      nextHref: `${path}?view=publication&state=hidden&cursor=c2&page=2`,
    });
    expect(readAdminListUrl(path, {}).hrefs(null)).toMatchObject({ firstHref: path, prevHref: null, nextHref: null });
  });

  it("以前の「次のページ」の URL（cursor だけ）は、何ページ目か分からない位置として開く", () => {
    const { apiUrl, page } = readAdminListUrl(path, { status: "all", cursor: "c2" });
    expect(page).toBeNull();
    expect(apiUrl.searchParams.get("cursor")).toBe("c2");
  });

  it("同名の複数指定とページの位置の誤りは BAD_REQUEST にする", () => {
    for (const params of [{ status: ["all", "pending"] }, { page: "2" }, { cursor: ["a", "b"] }]) {
      expect(() => readAdminListUrl(path, params)).toThrow(ApiError);
    }
  });

  it("詳細から戻る URL に、絞り込みとページの位置を残し、形式の誤りでは既定の URL に戻す", () => {
    expect(adminListHref(path, { status: "all" })).toBe(`${path}?status=all`);
    expect(adminListHref(path, { status: "all", cursor: "c3", prev: "c2" })).toBe(`${path}?status=all&cursor=c3&prev=c2`);
    expect(adminListHref(path, { status: "all", cursor: "c2", page: "2" })).toBe(`${path}?status=all&cursor=c2&page=2`);
    expect(adminListHref(path, { status: ["all", "pending"] }, `${path}?status=all`)).toBe(`${path}?status=all`);
  });

  it("選択肢にない値は、既定の選択肢を選んだ状態にする", () => {
    const options = [{ value: "pending" }, { value: "all" }];
    expect(selectedOption({ status: "all" }, "status", options, "pending")).toBe("all");
    expect(selectedOption({ status: "unknown" }, "status", options, "pending")).toBe("pending");
    expect(selectedOption({}, "status", options, "pending")).toBe("pending");
  });
});
