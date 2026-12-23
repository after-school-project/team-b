import { passwordFieldErrors, retryAfterMinutes, type PasswordFieldErrors } from "@/components/account/password-change-outcome";

/** 設定用リンクの確認と設定（API-SET-01・02）の応答から、画面の次の動作を決める。 */

/** 設定用リンクのトークンの形。違う形の値は、送らずに使えないリンクとして扱う。 */
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function tokenFrom(hash: string): string | null {
  const token = hash.replace(/^#/, "");
  return tokenPattern.test(token) ? token : null;
}

export type CheckOutcome =
  | { kind: "usable"; username: string }
  /** 期限切れ・使用済み・発行し直し済み・存在しない。サーバーは区別せずに返す。 */
  | { kind: "unusable" }
  | { kind: "limited"; minutes: number }
  /** リンクが使えるか分からない（通信の失敗、サーバーエラー）。 */
  | { kind: "unconfirmed" };

export function checkOutcome(status: number, body: unknown, retryAfter: string | null): CheckOutcome {
  if (status >= 200 && status < 300) {
    const username = (body as { data?: { username?: unknown } } | null)?.data?.username;
    return typeof username === "string" && username ? { kind: "usable", username } : { kind: "unconfirmed" };
  }
  if (status === 404) return { kind: "unusable" };
  if (status === 429) return { kind: "limited", minutes: retryAfterMinutes(retryAfter) };
  return { kind: "unconfirmed" };
}

export type SetupOutcome =
  | { kind: "set" }
  | { kind: "unusable" }
  | { kind: "invalid"; errors: PasswordFieldErrors }
  | { kind: "limited"; minutes: number }
  /** 設定できたか分からない。同じ再送キーで送り直す。 */
  | { kind: "unconfirmed" }
  | { kind: "failed" };

export function setupOutcome(status: number, body: unknown, retryAfter: string | null): SetupOutcome {
  if (status >= 200 && status < 300) {
    const state = (body as { data?: { state?: unknown } } | null)?.data?.state;
    return state === "set" ? { kind: "set" } : { kind: "unconfirmed" };
  }
  if (status >= 500) return { kind: "unconfirmed" };
  if (status === 404) return { kind: "unusable" };
  if (status === 429) return { kind: "limited", minutes: retryAfterMinutes(retryAfter) };
  if (status === 422) {
    const errors = passwordFieldErrors(body);
    if (errors.newPassword) return { kind: "invalid", errors: { newPassword: errors.newPassword } };
  }
  return { kind: "failed" };
}
