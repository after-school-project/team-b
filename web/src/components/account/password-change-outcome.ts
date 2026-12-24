import {
  containsUsername, currentPasswordErrors, isSamePassword, newPasswordErrors, passwordLengthError,
} from "@/auth/password-rules";

/** パスワードの変更（API-COM-03）の入力の確認と、応答から決める画面の次の動作。画面から使うため、サーバー専用の処理を読み込まない。 */

export type PasswordInput = { currentPassword: string; newPassword: string; confirmation: string };
export type PasswordFieldErrors = Partial<Record<keyof PasswordInput, string>>;

/**
 * 送信の前に画面で分かる誤り。よく使われるパスワードかどうかは、一覧を持つサーバーだけが判定する。
 * パスキーで確認済みで現在のパスワードの欄がないときは、今と同じかどうかもサーバーだけが判定する。
 */
export function validatePasswordInput(
  input: PasswordInput, username: string, currentPasswordRequired = true,
): PasswordFieldErrors {
  const errors: PasswordFieldErrors = {};
  if (currentPasswordRequired && !input.currentPassword) errors.currentPassword = currentPasswordErrors.required;

  Object.assign(errors, validateNewPassword(input, username));
  if (currentPasswordRequired && !errors.newPassword && isSamePassword(input.newPassword, input.currentPassword)) {
    errors.newPassword = newPasswordErrors.same_as_current;
  }
  return errors;
}

/** 新しいパスワードと確認の欄の誤り。パスワードの設定（AU-06）と共通。 */
export function validateNewPassword(
  { newPassword, confirmation }: Pick<PasswordInput, "newPassword" | "confirmation">, username: string,
): Pick<PasswordFieldErrors, "newPassword" | "confirmation"> {
  const errors: Pick<PasswordFieldErrors, "newPassword" | "confirmation"> = {};
  const length = passwordLengthError(newPassword);
  if (!newPassword) errors.newPassword = "新しいパスワードを入力してください。";
  else if (length) errors.newPassword = newPasswordErrors[length];
  else if (containsUsername(newPassword, username)) errors.newPassword = newPasswordErrors.contains_username;

  if (!confirmation) errors.confirmation = "確認のため、新しいパスワードをもう一度入力してください。";
  else if (confirmation !== newPassword) errors.confirmation = "新しいパスワードと一致していません。";
  return errors;
}

export type PasswordChangeOutcome =
  | { kind: "changed" }
  /** 変更されたか確認できない（サーバーエラー、通信の途中切断、200 でも本文を読めない）。同じ再送キーで送り直す。 */
  | { kind: "unconfirmed" }
  | { kind: "invalid"; errors: PasswordFieldErrors }
  | { kind: "limited"; minutes: number }
  /** 照合の後に、再発行など別の操作でパスワードが変わっていた。 */
  | { kind: "conflict" }
  | { kind: "unauthorized" }
  | { kind: "failed" };

/** `Retry-After`（秒）から、案内に出す待ち時間（分）を求める。読み取れなければ、ログインIDごとの制限の15分とする。 */
export function retryAfterMinutes(retryAfter: string | null): number {
  const seconds = retryAfter !== null && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 0;
  return seconds > 0 ? Math.ceil(seconds / 60) : 15;
}

export function passwordFieldErrors(body: unknown): PasswordFieldErrors {
  const fields = (body as { error?: { fields?: unknown } } | null)?.error?.fields;
  const errors: PasswordFieldErrors = {};
  for (const field of Array.isArray(fields) ? fields as Array<{ path?: unknown; code?: unknown } | null> : []) {
    const code = typeof field?.code === "string" ? field.code : "";
    if (field?.path === "currentPassword" && Object.hasOwn(currentPasswordErrors, code)) {
      errors.currentPassword = currentPasswordErrors[code as keyof typeof currentPasswordErrors];
    }
    if (field?.path === "newPassword" && Object.hasOwn(newPasswordErrors, code)) {
      errors.newPassword = newPasswordErrors[code as keyof typeof newPasswordErrors];
    }
  }
  return errors;
}

export function passwordChangeOutcome(status: number, body: unknown, retryAfter: string | null): PasswordChangeOutcome {
  if (status >= 200 && status < 300) {
    const state = (body as { data?: { state?: unknown } } | null)?.data?.state;
    return state === "changed" ? { kind: "changed" } : { kind: "unconfirmed" };
  }
  if (status >= 500) return { kind: "unconfirmed" };
  if (status === 422) {
    const errors = passwordFieldErrors(body);
    return Object.keys(errors).length > 0 ? { kind: "invalid", errors } : { kind: "failed" };
  }
  if (status === 429) return { kind: "limited", minutes: retryAfterMinutes(retryAfter) };
  if (status === 409) return { kind: "conflict" };
  if (status === 401 || status === 403) return { kind: "unauthorized" };
  return { kind: "failed" };
}
