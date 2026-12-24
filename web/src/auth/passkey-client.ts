import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";
import { useSyncExternalStore } from "react";

/**
 * 画面からのパスキーの登録とログイン（API-AUTH-04〜07）。公式クライアントに端末の操作と送受信を任せ、
 * 結果を画面の次の動作に変換する。認証APIは `code` だけを返すため、文言は画面で決める。
 */

/** 最後に受け取った応答。端末側の失敗（応答は成功）と、サーバーが断った失敗を区別するために使う。 */
export type PasskeyReply = {
  /** 端末の結果を送った要求（05・07）か。設定の取得（04・06）なら false。 */
  verifying: boolean;
  /** 応答の状態コード。応答を受け取れなければ null。 */
  status: number | null;
};

export type PasskeySignInOutcome =
  | { kind: "signed-in" }
  /** 端末側で取り消したか、時間切れになった。 */
  | { kind: "cancelled" }
  /** それ以外。原因は区別しない（docs/DESIGN.md §9.1）。 */
  | { kind: "failed" };

export type PasskeyRegistrationOutcome =
  | { kind: "registered"; id: string }
  | { kind: "cancelled" }
  /** 端末に、このアカウントのパスキーがすでにある。 */
  | { kind: "already-registered" }
  /** 端末に、本人確認か、パスキーを保存する機能がない。 */
  | { kind: "unsupported-device" }
  /** ログインから10分を過ぎた。 */
  | { kind: "login-again" }
  /** 10件に達している。 */
  | { kind: "limit" }
  | { kind: "unauthorized" }
  /** 端末の結果を送った後に、登録されたか確認できない。 */
  | { kind: "unconfirmed" }
  | { kind: "failed" };

type Result = { data: unknown; error: { code?: string } | null };

/** 端末側の取り消し・時間切れ。どちらも、ブラウザーは同じ `NotAllowedError` にする。 */
const cancelledCodes = new Set(["ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", "ERROR_CEREMONY_ABORTED"]);

const answered = ({ status }: PasskeyReply) => status !== null && status >= 200 && status < 300;

export function passkeySignInOutcome({ error }: Result, reply: PasskeyReply): PasskeySignInOutcome {
  if (reply.verifying && answered(reply) && !error) return { kind: "signed-in" };
  const cancelled = !reply.verifying && answered(reply) && cancelledCodes.has(error?.code ?? "");
  return { kind: cancelled ? "cancelled" : "failed" };
}

export function passkeyRegistrationOutcome({ data, error }: Result, reply: PasskeyReply): PasskeyRegistrationOutcome {
  const code = error?.code ?? "";
  if (reply.verifying && (answered(reply) || reply.status === null || reply.status >= 500)) {
    const id = (data as { id?: unknown } | null)?.id;
    return !error && typeof id === "string" ? { kind: "registered", id } : { kind: "unconfirmed" };
  }
  if (!answered(reply)) {
    if (code === "RECENT_LOGIN_REQUIRED") return { kind: "login-again" };
    if (code === "PASSKEY_LIMIT_REACHED") return { kind: "limit" };
    return { kind: reply.status === 401 || reply.status === 403 ? "unauthorized" : "failed" };
  }
  if (cancelledCodes.has(code)) return { kind: "cancelled" };
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") return { kind: "already-registered" };
  if (code.startsWith("ERROR_AUTHENTICATOR_MISSING_")) return { kind: "unsupported-device" };
  return { kind: "failed" };
}

function createClient() {
  const reply: PasskeyReply = { verifying: false, status: null };
  const client = createAuthClient({
    plugins: [passkeyClient()],
    fetchOptions: {
      async customFetchImpl(input, init) {
        const url = new URL(input instanceof Request ? input.url : input, window.location.origin);
        reply.verifying = init?.method === "POST";
        reply.status = null;
        // 公式クライアントは、パスキーの名前を設定の取得のURLにも付ける。サーバーは使わないため、アクセスログに残さないように外す。
        url.search = "";
        try {
          const response = await fetch(url, init);
          reply.status = response.status;
          return response;
        } catch {
          // 例外のままにすると、端末側の失敗と区別できない。
          return Response.json({ code: "NETWORK_ERROR" }, { status: 503 });
        }
      },
    },
  });
  return { client, reply };
}

/** 登録済みのパスキーでログインする。端末が示す候補から本人が選ぶため、ログインIDは送らない。 */
export async function signInWithPasskey(): Promise<PasskeySignInOutcome> {
  const { client, reply } = createClient();
  try {
    return passkeySignInOutcome(await client.signIn.passkey() as Result, reply);
  } catch {
    return { kind: "failed" };
  }
}

/** この端末のパスキーを、ログイン中の本人に登録する。 */
export async function registerPasskey(name: string): Promise<PasskeyRegistrationOutcome> {
  const { client, reply } = createClient();
  try {
    return passkeyRegistrationOutcome(await client.passkey.addPasskey({ name }) as Result, reply);
  } catch {
    return { kind: reply.verifying ? "unconfirmed" : "failed" };
  }
}

const subscribe = () => () => {};

/** ブラウザーがパスキーに対応しているか。サーバーでの描画と、画面が動き始めるまでは分からないため null。 */
export function usePasskeySupport(): boolean | null {
  return useSyncExternalStore(subscribe, () => typeof window.PublicKeyCredential === "function", () => null);
}
