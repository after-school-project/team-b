import { describe, expect, it } from "vitest";
import { accountFieldPath, setupLinkOutcome } from "../../src/app/admin/users/setup-link-outcome";
import { checkOutcome, setupOutcome, tokenFrom } from "../../src/app/setup/setup-outcome";

/** 設定用リンクのAPIの応答から画面の動作を決める処理（#170）。 */

const link = {
  userId: "u1", username: "demo_001", displayName: null, baseRole: "student", privateRealName: "架空 花子",
  setupUrl: "https://school.example/setup#token",
};
const expiresAt = "2026-12-31T06:00:00.000Z";
const operation = { resource: { type: "account_batch", id: "batch" }, version: null, state: "issued", affectedCount: 1 };
const body = (data: object, meta: object = {}) => ({ data: { operation, links: [link], expiresAt, skipped: null, ...data }, meta });

describe("発行・再発行の応答", () => {
  it("リンクを受け取れたら結果を、再送だったら発行済みを示す", () => {
    expect(setupLinkOutcome(201, body({}))).toEqual({ kind: "issued", links: [link], expiresAt, skipped: [], version: null });
    expect(setupLinkOutcome(201, body({ links: null, expiresAt: null }, { replayed: true })))
      .toEqual({ kind: "replayed", resourceId: "batch", count: 1, version: null });
  });

  it("1人の再発行は、人数のない結果と新しい版番号を読む", () => {
    const one = { resource: { type: "user", id: "u1" }, version: 4, state: "reset" };
    expect(setupLinkOutcome(200, body({ operation: one }))).toMatchObject({ kind: "issued", version: 4 });
    expect(setupLinkOutcome(200, body({ operation: one, links: null, expiresAt: null }, { replayed: true })))
      .toEqual({ kind: "replayed", resourceId: "u1", count: 1, version: 4 });
  });

  it("全員が対象外の一括再発行は、理由だけの結果にする", () => {
    const skipped = [{ username: "demo_001", reason: "already_set" }];
    expect(setupLinkOutcome(200, body({ operation: { ...operation, affectedCount: 0 }, links: [], expiresAt: null, skipped })))
      .toEqual({ kind: "issued", links: [], expiresAt: null, skipped, version: null });
  });

  it.each([
    ["本文を読めない", null], ["リンクがない", body({ links: null })], ["人数が合わない", body({ links: [] })],
    ["期限がない", body({ expiresAt: null })], ["リンクの一部が欠けている", body({ links: [{ ...link, setupUrl: "" }] })],
    ["理由が分からない", body({ skipped: [{ username: "demo_002", reason: "other" }] })],
  ])("成功の応答でも、%sなら確定とみなさない", (_, value) => {
    expect(setupLinkOutcome(201, value)).toEqual({ kind: "unconfirmed" });
  });

  it("拒否の理由を区別する", () => {
    const fields = [{ path: "accounts.3.username", code: "taken", message: "発行済みです。" }];
    expect(setupLinkOutcome(409, { error: { code: "USERNAME_TAKEN", fields } })).toEqual({ kind: "taken", fields });
    expect(setupLinkOutcome(422, { error: { code: "VALIDATION_ERROR", fields } })).toEqual({ kind: "rejected", fields });
    expect(setupLinkOutcome(409, { error: { code: "VERSION_CONFLICT" } })).toEqual({ kind: "conflict" });
    expect(setupLinkOutcome(503, null)).toEqual({ kind: "unconfirmed" });
    expect(setupLinkOutcome(401, null)).toEqual({ kind: "unauthenticated" });
    expect(setupLinkOutcome(403, null)).toEqual({ kind: "denied" });
    expect(accountFieldPath("accounts.3.username")).toEqual({ index: 3, field: "username" });
    expect(accountFieldPath("schoolVerified")).toBeNull();
  });
});

describe("設定用リンクを開いた画面の応答", () => {
  it("決まった形のトークンだけを送る", () => {
    const token = "A_-9".repeat(10) + "abc";
    expect(tokenFrom(`#${token}`)).toBe(token);
    for (const hash of ["", "#", `#${token}a`, `#${token.slice(1)}`, `#${token.slice(1)}.`]) expect(tokenFrom(hash)).toBeNull();
  });

  it("使えないリンクと、確認できなかったことを分ける", () => {
    expect(checkOutcome(200, { data: { username: "demo_001" } }, null)).toEqual({ kind: "usable", username: "demo_001" });
    expect(checkOutcome(404, null, null)).toEqual({ kind: "unusable" });
    expect(checkOutcome(429, null, "61")).toEqual({ kind: "limited", minutes: 2 });
    for (const status of [200, 403, 500, 503]) expect(checkOutcome(status, null, null)).toEqual({ kind: "unconfirmed" });
  });

  it("設定の結果と、パスワードの条件の誤りを読む", () => {
    expect(setupOutcome(200, { data: { state: "set" } }, null)).toEqual({ kind: "set" });
    expect(setupOutcome(200, null, null)).toEqual({ kind: "unconfirmed" });
    expect(setupOutcome(503, null, null)).toEqual({ kind: "unconfirmed" });
    expect(setupOutcome(404, null, null)).toEqual({ kind: "unusable" });
    expect(setupOutcome(429, null, null)).toMatchObject({ kind: "limited" });
    const invalid = setupOutcome(422, { error: { fields: [{ path: "newPassword", code: "too_common", message: "x" }] } }, null);
    expect(invalid).toMatchObject({ kind: "invalid", errors: { newPassword: expect.stringContaining("よく使われる") } });
    expect(setupOutcome(422, { error: { fields: [] } }, null)).toEqual({ kind: "failed" });
  });
});
