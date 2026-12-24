import { afterEach, describe, expect, it, vi } from "vitest";
import {
  passkeyRegistrationOutcome, passkeySignInOutcome, registerPasskey, type PasskeyReply,
} from "../../src/auth/passkey-client";
import { recentLoginExpiry } from "../../src/auth/passkey-rules";

const options: PasskeyReply = { verifying: false, status: 200 };
const verification = (status: number | null): PasskeyReply => ({ verifying: true, status });
const failure = (code?: string) => ({ data: null, error: { code } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("パスキーでのログインの結果", () => {
  it("サーバーが認めたときだけログインとみなす", () => {
    expect(passkeySignInOutcome({ data: { user: { id: "u" } }, error: null }, verification(200))).toEqual({ kind: "signed-in" });
    expect(passkeySignInOutcome({ data: {}, error: null }, options)).toEqual({ kind: "failed" });
  });

  it.each(["ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", "ERROR_CEREMONY_ABORTED"])("端末側の取り消し（%s）を失敗と区別する", (code) => {
    expect(passkeySignInOutcome(failure(code), options)).toEqual({ kind: "cancelled" });
  });

  it.each([
    ["端末側のほかの失敗", "AUTH_CANCELLED", options],
    ["サーバーの拒否", "PASSKEY_AUTHENTICATION_FAILED", verification(401)],
    ["サーバーエラー", "AUTH_REQUEST_FAILED", verification(500)],
    ["設定の取得の制限", "RATE_LIMITED", { verifying: false, status: 429 }],
    ["設定の取得の通信の失敗", "NETWORK_ERROR", { verifying: false, status: null }],
    ["通信の失敗", "NETWORK_ERROR", verification(null)],
  ] as const)("%sは、原因を区別しない失敗にする", (_label, code, reply) => {
    expect(passkeySignInOutcome(failure(code), reply)).toEqual({ kind: "failed" });
  });
});

describe("パスキーの登録の結果", () => {
  it("IDを受け取れたときだけ登録済みとみなし、確認できないときは区別する", () => {
    expect(passkeyRegistrationOutcome({ data: { id: "p1" }, error: null }, verification(200))).toEqual({ kind: "registered", id: "p1" });
    expect(passkeyRegistrationOutcome({ data: null, error: null }, verification(200))).toEqual({ kind: "unconfirmed" });
    expect(passkeyRegistrationOutcome(failure("UNKNOWN_ERROR"), verification(200))).toEqual({ kind: "unconfirmed" });
    expect(passkeyRegistrationOutcome(failure("NETWORK_ERROR"), verification(null))).toEqual({ kind: "unconfirmed" });
    expect(passkeyRegistrationOutcome(failure("AUTH_REQUEST_FAILED"), verification(500))).toEqual({ kind: "unconfirmed" });
  });

  it.each([
    ["RECENT_LOGIN_REQUIRED", 403, "login-again"],
    ["PASSKEY_LIMIT_REACHED", 409, "limit"],
    ["AUTH_REQUIRED", 401, "unauthorized"],
    ["ACCOUNT_SUSPENDED", 403, "unauthorized"],
    ["RATE_LIMITED", 429, "failed"],
    ["PASSKEY_REGISTRATION_FAILED", 400, "failed"],
  ])("サーバーの応答 %s を、画面の動作に変える", (code, status, kind) => {
    expect(passkeyRegistrationOutcome(failure(code), { verifying: false, status })).toEqual({ kind });
    expect(passkeyRegistrationOutcome(failure(code), verification(status))).toEqual({ kind });
  });

  it.each([
    ["ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", "cancelled"],
    ["ERROR_CEREMONY_ABORTED", "cancelled"],
    ["ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED", "already-registered"],
    ["ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT", "unsupported-device"],
    ["ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT", "unsupported-device"],
    ["ERROR_INVALID_RP_ID", "failed"],
    ["UNKNOWN_ERROR", "failed"],
  ])("端末側の %s を、画面の動作に変える", (code, kind) => {
    expect(passkeyRegistrationOutcome(failure(code), options)).toEqual({ kind });
  });

  it("設定の取得のURLに、パスキーの名前を付けない", async () => {
    // 公式クライアントは、Node.js では環境変数の値を接続先に使う（ブラウザーでは、開いているページ）。
    vi.stubEnv("BETTER_AUTH_URL", undefined);
    const urls: string[] = [];
    vi.stubGlobal("window", { location: { origin: "https://school.example" } });
    vi.stubGlobal("fetch", async (url: URL) => {
      urls.push(url.href);
      return Response.json({ code: "RECENT_LOGIN_REQUIRED" }, { status: 403 });
    });
    expect(await registerPasskey("花子のスマートフォン")).toEqual({ kind: "login-again" });
    expect(urls).toEqual(["https://school.example/api/auth/passkey/generate-register-options"]);
  });

  it("通信できないときは、登録していないとみなす", async () => {
    vi.stubGlobal("window", { location: { origin: "https://school.example" } });
    vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
    expect(await registerPasskey("端末")).toEqual({ kind: "failed" });
  });
});

it("ログインからちょうど10分で期限になる", () => {
  const loggedInAt = new Date("2026-12-24T00:00:00.000Z");
  expect(recentLoginExpiry(loggedInAt, new Date("2026-12-24T00:09:59.999Z"))).toEqual(new Date("2026-12-24T00:10:00.000Z"));
  expect(recentLoginExpiry(loggedInAt, new Date("2026-12-24T00:10:00.000Z"))).toBeNull();
});
