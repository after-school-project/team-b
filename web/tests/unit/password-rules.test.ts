import { describe, expect, it } from "vitest";
import {
  passwordChangeOutcome, retryAfterMinutes, validatePasswordInput,
} from "../../src/components/account/password-change-outcome";
import { isCommonPassword } from "../../src/auth/common-passwords";
import { keyedDigest } from "../../src/auth/keyed-digest";
import { containsUsername, isSamePassword, newPasswordErrors, passwordLengthError } from "../../src/auth/password-rules";

/** UTF-16 で2単位、コードポイントで1つの文字。 */
const pair = "𠮷";

describe("パスワードの条件", () => {
  it.each([
    ["UTF-16で11", "a".repeat(11), "too_short"],
    ["UTF-16で12", "a".repeat(12), null],
    ["UTF-16で12・コードポイントで11", "a".repeat(10) + pair, null],
    ["UTF-16で128", "a".repeat(126) + pair, null],
    ["UTF-16で129・コードポイントで128", "a".repeat(127) + pair, "too_long"],
  ])("文字数を String#length で数える：%s", (_label, password, expected) => {
    expect(passwordLengthError(password)).toBe(expected);
  });

  it("ログインIDを、大文字・小文字と全角・半角を区別せずに探す", () => {
    expect(containsUsername("my-POC_S001-pass", "poc_s001")).toBe(true);
    expect(containsUsername("ｐｏｃ＿ｓ００１のひみつ", "poc_s001")).toBe(true);
    expect(containsUsername("poc-s001-himitsu", "poc_s001")).toBe(false);
  });

  it.each(["password1234", "PassWord1234", "ｐａｓｓｗｏｒｄ１２３４", "qwertyuiop123", "123456789012", "saitama2026!", "zzzzzzzzzzzzz"])(
    "よく使われるパスワード %s を拒否する", (password) => {
      expect(isCommonPassword(password)).toBe(true);
    });

  it.each(["kaze-ni-yureru-ki", "むらさきいろのでんしゃにのる", "x7Vq-9Lm2-Tz4w"])("一覧にない %s は拒否しない", (password) => {
    expect(isCommonPassword(password)).toBe(false);
  });

  it("認証ライブラリと同じく、NFKC にそろえて同じパスワードか判定する", () => {
    expect(isSamePassword("ａｂｃ", "abc")).toBe(true);
    expect(isSamePassword("ABC", "abc")).toBe(false);
  });
});

describe("秘密値を使うHMAC", () => {
  it("秘密値・用途・値の区切りが違えば別の値になる", () => {
    const base = keyedDigest("secret", "a", ["x", "y"]);
    expect(keyedDigest("secret", "a", ["x", "y"])).toBe(base);
    for (const other of [
      keyedDigest("other", "a", ["x", "y"]), keyedDigest("secret", "b", ["x", "y"]), keyedDigest("secret", "a", ["xy", ""]),
    ]) expect(other).not.toBe(base);
    expect(() => keyedDigest("", "a", ["x"])).toThrow();
  });
});

describe("変更フォームの確認", () => {
  const valid = { currentPassword: "now-using-this-1", newPassword: "kaze-ni-yureru-ki", confirmation: "kaze-ni-yureru-ki" };

  it("正しい入力に誤りを出さない", () => {
    expect(validatePasswordInput(valid, "poc_s001")).toEqual({});
  });

  it("未入力の項目をすべて示す", () => {
    expect(Object.keys(validatePasswordInput({ currentPassword: "", newPassword: "", confirmation: "" }, "poc_s001")))
      .toEqual(["currentPassword", "newPassword", "confirmation"]);
  });

  it.each([
    ["短い", "short", newPasswordErrors.too_short],
    ["長い", "a".repeat(129), newPasswordErrors.too_long],
    ["ログインIDを含む", "xx-poc_s001-xx", newPasswordErrors.contains_username],
    ["今と同じ", valid.currentPassword, newPasswordErrors.same_as_current],
  ])("新しいパスワードが%s", (_label, newPassword, message) => {
    expect(validatePasswordInput({ ...valid, newPassword, confirmation: newPassword }, "poc_s001")).toEqual({ newPassword: message });
  });

  it("確認が一致しない", () => {
    expect(Object.keys(validatePasswordInput({ ...valid, confirmation: "kaze-ni-yureru-k" }, "poc_s001"))).toEqual(["confirmation"]);
  });
});

describe("変更の応答", () => {
  const invalid = (path: string, code: string) => ({ error: { code: "VALIDATION_FAILED", fields: [{ path, code, message: "x" }] } });

  it.each([
    [200, { data: { state: "changed" } }, { kind: "changed" }],
    [200, null, { kind: "unconfirmed" }],
    [503, null, { kind: "unconfirmed" }],
    [409, null, { kind: "conflict" }],
    [401, null, { kind: "unauthorized" }],
    [403, null, { kind: "unauthorized" }],
    [400, null, { kind: "failed" }],
    [422, invalid("newPassword", "too_common"), { kind: "invalid", errors: { newPassword: newPasswordErrors.too_common } }],
    [422, invalid("currentPassword", "incorrect"), { kind: "invalid", errors: { currentPassword: "現在のパスワードが違います。" } }],
    [422, invalid("newPassword", "toString"), { kind: "failed" }],
    [422, null, { kind: "failed" }],
  ])("%i %j", (status, body, expected) => {
    expect(passwordChangeOutcome(status, body, null)).toEqual(expected);
  });

  it("制限中は Retry-After を分に切り上げ、なければ15分とする", () => {
    expect(passwordChangeOutcome(429, null, "601")).toEqual({ kind: "limited", minutes: 11 });
    expect([retryAfterMinutes("60"), retryAfterMinutes("1"), retryAfterMinutes(null), retryAfterMinutes("x")]).toEqual([1, 1, 15, 15]);
  });
});
