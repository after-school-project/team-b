import { toNextJsHandler } from "better-auth/next-js";
import { z } from "zod";
import { describeFailure, hasFailureCode } from "@/api/safe-failure";
import { collectAuthFailure } from "./failure";
import { withRegistration } from "./passkey-registration";
import { getAuthServer, getAuthSession } from "./server";
import { authOrigin } from "./web-config";

const user = z.object({ id: z.string() });
const signIn = z.object({ redirect: z.literal(false), user });
const getSession = z.object({ session: z.object({ expiresAt: z.string() }), user }).nullable();
const signOut = z.object({ success: z.literal(true) });
/** 登録の設定。`displayName` にはSDKが内部用のメールを入れるため、ログインID（`name`）に置き換える。 */
const passkeyRegistrationOptions = z.object({
  rp: z.object({ id: z.string(), name: z.string() }),
  user: z.object({ id: z.string(), name: z.string() }).transform(({ id, name }) => ({ id, name, displayName: name })),
  challenge: z.string(),
  pubKeyCredParams: z.array(z.object({ type: z.string(), alg: z.number() })),
  timeout: z.number(),
  excludeCredentials: z.array(z.object({ id: z.string(), type: z.string(), transports: z.array(z.string()).optional() })),
  authenticatorSelection: z.object({
    residentKey: z.literal("required"), requireResidentKey: z.literal(true), userVerification: z.literal("required"),
  }),
  attestation: z.literal("none"),
});
/** ログインの設定。端末に保存されたパスキーから本人が選ぶため、登録済みの識別子（`allowCredentials`）は返さない。 */
const passkeyAuthenticationOptions = z.object({
  challenge: z.string(), timeout: z.number(), rpId: z.string(), userVerification: z.literal("required"),
});

type Failure = readonly [status: number, code: string];
type PublicRoute = {
  /** 応答に含める項目。 */
  response: z.ZodType;
  /** SDK が断った要求（4xx）の、応答の状態コードと code。省略時は `requestFailure`。 */
  failure?: (status: number, code: unknown) => Failure;
};

function requestFailure(status: number): Failure {
  return status === 401 ? [401, "INVALID_USERNAME_OR_PASSWORD"] : [status, "AUTH_REQUEST_FAILED"];
}

/** 登録（API-AUTH-04・05）を断った理由。SDK の理由は区別せず、検証の失敗として返す。 */
function passkeyRegistrationFailure(status: number, code: unknown): Failure {
  switch (code) {
    case "AUTH_REQUIRED":
    case "ACCOUNT_NOT_READY":
    case "ACCOUNT_SUSPENDED":
    case "PASSWORD_CHANGE_REQUIRED":
    case "RECENT_LOGIN_REQUIRED":
    case "PASSKEY_LIMIT_REACHED":
      return [status, code];
    // 確認した直後に、セッションが失効したか10分を過ぎたときの SDK の応答。
    case "UNAUTHORIZED":
      return [401, "AUTH_REQUIRED"];
    case "SESSION_NOT_FRESH":
      return [403, "RECENT_LOGIN_REQUIRED"];
    default:
      return [400, "PASSKEY_REGISTRATION_FAILED"];
  }
}

const passkeyAuthenticationPath = "/api/auth/passkey/verify-authentication";
const publicRoutes = new Map<string, PublicRoute>([
  ["POST /api/auth/sign-in/username", { response: signIn }],
  ["GET /api/auth/get-session", { response: getSession }],
  ["POST /api/auth/sign-out", { response: signOut }],
  ["GET /api/auth/passkey/generate-register-options", {
    response: passkeyRegistrationOptions, failure: passkeyRegistrationFailure,
  }],
  ["POST /api/auth/passkey/verify-registration", {
    response: z.object({ id: z.string() }), failure: passkeyRegistrationFailure,
  }],
  ["GET /api/auth/passkey/generate-authenticate-options", { response: passkeyAuthenticationOptions }],
  // 未登録・検証の失敗・期限切れなど、原因を区別しない。
  ["POST " + passkeyAuthenticationPath, {
    response: z.object({ user }), failure: () => [401, "PASSKEY_AUTHENTICATION_FAILED"],
  }],
]);

function errorResponse(status: number, code: string, headers = new Headers()) {
  headers.set("Cache-Control", "no-store");
  return Response.json({ code }, { status, headers });
}

export async function handleAuthRequest(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  const route = publicRoutes.get(request.method + " " + path);

  if (!route) return errorResponse(404, "NOT_FOUND");

  return collectAuthFailure(async (failure) => {
    const response = await withRegistration(() => respond(request, path, route, failure));
    if (response.status >= 500) {
      // path は公開する経路（publicRoutes）のどれか。入力値・SQL・引数は出さない。
      console.error("認証APIの処理に失敗しました。", { path, status: response.status, ...describeFailure(failure.error) });
    }
    return response;
  });
}

async function respond(
  request: Request, path: string, route: PublicRoute, failure: { error?: unknown },
): Promise<Response> {
  try {
    if (request.method === "POST" && request.headers.get("Origin") !== authOrigin()) {
      return errorResponse(403, "ORIGIN_NOT_ALLOWED");
    }

    const auth = await getAuthServer();
    const handlers = toNextJsHandler(auth);
    const response = await (request.method === "GET" ? handlers.GET : handlers.POST)(request);
    const headers = new Headers({ "Cache-Control": "no-store" });

    if (response.status === 429) {
      const retryAfter = response.headers.get("Retry-After") ?? response.headers.get("X-Retry-After");
      if (retryAfter) headers.set("Retry-After", retryAfter);
      return errorResponse(429, "RATE_LIMITED", headers);
    }
    if (!response.ok) {
      // SDK はパスキーの照合中のDBエラーも、照合の失敗と同じ400にする。本人の失敗と区別し、サーバーの失敗として記録する。
      const failed = response.status >= 500 || (path === passkeyAuthenticationPath && hasFailureCode(failure.error));
      if (failed) return errorResponse(Math.max(response.status, 500), "AUTH_REQUEST_FAILED");
      const { code } = z.object({ code: z.unknown() }).catch({ code: undefined }).parse(await response.json().catch(() => null));
      return errorResponse(...(route.failure ?? requestFailure)(response.status, code));
    }

    const body = route.response.parse(await response.json());
    // Better Auth's sign-out can return success even when its DB deletion fails.
    if (path === "/api/auth/sign-out" && await getAuthSession(request.headers)) {
      return errorResponse(503, "AUTH_REQUEST_FAILED");
    }
    for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
    return Response.json(body, { headers });
  } catch (error) {
    failure.error = error;
    return errorResponse(500, "AUTH_REQUEST_FAILED");
  }
}
