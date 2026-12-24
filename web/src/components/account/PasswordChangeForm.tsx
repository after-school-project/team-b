"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useFocusedFieldError } from "@/app/focused-field-error";
import { newPasswordHint } from "@/auth/password-rules";
import { Button, VisuallyHidden } from "@/components/ui";
import {
  passwordChangeOutcome, validatePasswordInput, type PasswordChangeOutcome, type PasswordFieldErrors, type PasswordInput,
} from "./password-change-outcome";
import styles from "./PasswordChangeForm.module.css";
import { PasswordField } from "./PasswordField";
import { useEarlyInput } from "./use-early-input";

const empty: PasswordInput = { currentPassword: "", newPassword: "", confirmation: "" };
const fieldOrder = ["currentPassword", "newPassword", "confirmation"] as const;

type Notice = { message: string; reload?: boolean } | null;

type PasswordChangeFormProps = {
  /** 本人のログインID。パスワード管理ソフトへの手がかりと、条件の確認に使う。 */
  username: string;
  labelledBy: string;
  submitLabel: string;
  /** 現在のパスワードの欄を出すか。パスキーでログインしてから10分以内なら出さない。 */
  currentPasswordRequired?: boolean;
  /** 欄を出さずに送ったが、10分を過ぎて現在のパスワードが必要になったとき。呼び出し側で `currentPasswordRequired` を変える。 */
  onCurrentPasswordRequired?: () => void;
  /** 主要のボタンを欄の幅いっぱいにする（ログイン画面）。 */
  fullWidth?: boolean;
  /** 送信中に加えて、呼び出し側の処理（ログアウトなど）の間も操作できないようにする。 */
  disabled?: boolean;
  /** 送信を始めてよいか。呼び出し側の別の処理と同時に進めないために使う。 */
  onStart?: () => boolean;
  onSettled?: () => void;
  onChanged: () => void;
  /** 主要のボタンの後に置く操作（ログアウトなど）。 */
  children?: ReactNode;
};

/**
 * 本人のパスワードを変更するフォーム（docs/DESIGN.md §9.1・§9.24）。ログイン画面（仮パスワードの変更）と GE-07 で共用する。
 * 変更できたか確認できないときは入力を残し、同じ内容の送り直しに同じ再送キーを使う。
 */
export function PasswordChangeForm({
  username, labelledBy, submitLabel, currentPasswordRequired = true, onCurrentPasswordRequired, fullWidth = false,
  disabled = false, onStart, onSettled, onChanged, children,
}: PasswordChangeFormProps) {
  const formId = useId();
  const [input, setInput] = useState<PasswordInput>(empty);
  /** 変更が済んだら変え、欄を作り直して表示の切り替えも既定（非表示）に戻す。 */
  const [fieldsKey, setFieldsKey] = useState(0);
  const [errors, setErrors] = useState<PasswordFieldErrors>({});
  const [notice, setNotice] = useState<Notice>(null);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const focusedError = useFocusedFieldError();
  /** 変更できたか確認できない送信の内容と再送キー。変更が確定したら消す。 */
  const unconfirmed = useRef(new Map<string, string>());
  /** 現在のパスワードなしで送り、変更できたか確認できていない新しいパスワード。 */
  const [unconfirmedPassword, setUnconfirmedPassword] = useState<string | null>(null);
  // 同じ内容で送り直せば結果を確認できるため、その間は10分を過ぎても現在のパスワードの欄を出さない。
  const asksCurrentPassword = currentPasswordRequired && input.newPassword !== unconfirmedPassword;
  const locked = sending || disabled;
  const form = useEarlyInput(fieldOrder, update);

  function update(field: keyof PasswordInput, value: string) {
    setInput((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  /** エラーを表示し、最初の誤りの欄へフォーカスを移す。 */
  function showErrors(found: PasswordFieldErrors) {
    const first = fieldOrder.find((field) => found[field]);
    const inputId = first && `${formId}-${first}`;
    flushSync(() => {
      setSending(false);
      setErrors(found);
      if (found.currentPassword) {
        setUnconfirmedPassword(null);
        if (!currentPasswordRequired) onCurrentPasswordRequired?.();
      }
      setNotice(first ? { message: "入力内容を確認してください。" } : null);
      focusedError.update(inputId, first && found[first]);
    });
    if (inputId) document.getElementById(inputId)?.focus();
  }

  async function send(body: string): Promise<PasswordChangeOutcome> {
    const key = unconfirmed.current.get(body) ?? crypto.randomUUID();
    let outcome: PasswordChangeOutcome;
    try {
      const response = await fetch("/api/v1/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body,
      });
      outcome = passwordChangeOutcome(
        response.status, await response.json().catch(() => null), response.headers.get("Retry-After"),
      );
    } catch {
      // 送信できたか分からない（通信の途中切断を含む）。
      outcome = { kind: "unconfirmed" };
    }
    if (outcome.kind === "unconfirmed") unconfirmed.current.set(body, key);
    if (outcome.kind === "changed") unconfirmed.current.clear();
    return outcome;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || disabled) return;
    const found = validatePasswordInput(input, username, asksCurrentPassword);
    if (Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }
    if (onStart && !onStart()) return;

    inFlight.current = true;
    setSending(true);
    setErrors({});
    setNotice(null);
    focusedError.update();
    try {
      const outcome = await send(JSON.stringify({
        ...(asksCurrentPassword && { currentPassword: input.currentPassword }), newPassword: input.newPassword,
      }));
      switch (outcome.kind) {
        case "changed":
          setInput(empty);
          setUnconfirmedPassword(null);
          setFieldsKey((current) => current + 1);
          onChanged();
          break;
        case "unconfirmed":
          if (!asksCurrentPassword) setUnconfirmedPassword(input.newPassword);
          setNotice({
            message: `変更できたか確認できませんでした。入力を変えずにもう一度「${submitLabel}」を押すと、同じ変更として確認します。`,
          });
          break;
        case "invalid":
          showErrors(outcome.errors);
          break;
        case "limited":
          setNotice({
            message: `試行回数が多いため、しばらく変更できません。約${outcome.minutes}分後にもう一度お試しください。`,
          });
          break;
        case "conflict":
          setNotice({ message: "パスワードが別の操作で変更されています。ログイン状態を確認してください。", reload: true });
          break;
        case "unauthorized":
          setNotice({ message: "ログイン状態を確認できませんでした。再読み込みしてください。", reload: true });
          break;
        case "failed":
          setNotice({ message: "変更できませんでした。時間をおいてもう一度お試しください。" });
          break;
      }
    } finally {
      inFlight.current = false;
      setSending(false);
      onSettled?.();
    }
  }

  function row(field: keyof PasswordInput, label: string, autoComplete: string, hint?: string) {
    return (
      <PasswordField key={`${field}-${fieldsKey}`} id={`${formId}-${field}`} name={field} label={label} hint={hint}
        autoComplete={autoComplete} value={input[field]} error={errors[field]} disabled={locked}
        onChange={(value) => update(field, value)} />
    );
  }

  return (
    // method="post": JavaScript が動く前に送信されても、パスワードを URL に含めない。
    <form ref={form} className={styles.form} method="post" onSubmit={submit} noValidate aria-labelledby={labelledBy}>
      {notice ? (
        <div key={focusedError.attempt} className={styles.formError} role="alert">
          <p>
            {notice.message}
            {focusedError.message ? <VisuallyHidden>{focusedError.message}</VisuallyHidden> : null}
          </p>
          {notice.reload ? (
            <Button type="button" variant="secondary" onClick={() => window.location.reload()}>再読み込み</Button>
          ) : null}
        </div>
      ) : null}
      {/* パスワード管理ソフトが、どのログインIDのパスワードかを判別するための欄。表示も読み上げもしない。 */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      {asksCurrentPassword ? row("currentPassword", "現在のパスワード", "current-password") : (
        <p className={styles.verified}>パスキーで確認済みのため、現在のパスワードは不要です。</p>
      )}
      {row("newPassword", "新しいパスワード", "new-password", newPasswordHint)}
      {row("confirmation", "新しいパスワード（確認）", "new-password")}
      <div className={fullWidth ? styles.stackedActions : styles.actions}>
        <Button type="submit" pill wide={!fullWidth} pending={sending} disabled={disabled}>
          {sending ? "変更中…" : submitLabel}
        </Button>
        {children}
      </div>
    </form>
  );
}
