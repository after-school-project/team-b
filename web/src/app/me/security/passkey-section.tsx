"use client";

import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type FormEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { OutcomeAlert, type OutcomeAlertMessage } from "@/app/admin/outcome-alert";
import { outcomeMessage, submitOutcome } from "@/app/admin/submit-outcome";
import { useKeyedRequest } from "@/app/use-keyed-request";
import { registerPasskey, type PasskeyRegistrationOutcome } from "@/auth/passkey-client";
import { maxPasskeys, passkeyNameMaxLength, type PasskeySettings } from "@/auth/passkey-rules";
import { ConfirmDialog } from "@/components/dialog/ConfirmDialog";
import { EmptyState } from "@/components/feedback/StateMessage";
import { CheckIcon } from "@/components/icons/Icons";
import { Button, Card, Field, FieldError, FieldHint, FieldLabel, SectionHeading, TextInput } from "@/components/ui";
import styles from "./page.module.css";
import { Relogin } from "./relogin";

type Passkey = PasskeySettings["passkeys"][number];

type Exclusive = {
  /** ほかの操作（パスワードの変更・ログアウト）の間は、操作できないようにする。 */
  disabled: boolean;
  onStart: () => boolean;
  onSettled: () => void;
};

type PasskeySectionProps = Exclusive & {
  passkeys: Passkey[];
  /** ブラウザーが対応しているか。分かるまでは null。 */
  supported: boolean | null;
  recentLogin: boolean;
  relogin: ComponentProps<typeof Relogin>;
  onRegistered: (passkey: Passkey) => void;
  onDeleted: (id: string) => void;
  onLoginExpired: () => void;
};

/** 登録できなかったときの案内。端末側の取り消しは、案内を出さずに入力の状態へ戻す。 */
function registrationMessage(
  kind: Exclude<PasskeyRegistrationOutcome["kind"], "registered" | "cancelled">,
): OutcomeAlertMessage {
  switch (kind) {
    case "already-registered":
      return { message: "この端末のパスキーは、すでに登録されています。", reload: false };
    case "unsupported-device":
      return { message: "この端末では登録できません。画面ロック（顔・指紋・PINなど）を設定してから、もう一度お試しください。", reload: false };
    case "login-again":
      return { message: "ログインから10分を過ぎたため、登録できませんでした。", reload: false };
    case "limit":
      return { message: `登録できるのは${maxPasskeys}件までです。最新の一覧を確認してください。`, reload: true };
    case "unauthorized":
      return { message: "ログイン状態を確認できませんでした。再読み込みしてください。", reload: true };
    case "unconfirmed":
      return { message: "登録できたか確認できませんでした。最新の一覧を確認してください。", reload: true };
    case "failed":
      return { message: "パスキーを登録できませんでした。時間をおいてもう一度お試しください。", reload: false };
  }
}

/** パスキーの一覧・登録・削除（GE-07。docs/DESIGN.md §9.24）。 */
export function PasskeySection({
  passkeys, supported, recentLogin, relogin, onRegistered, onDeleted, onLoginExpired, ...exclusive
}: PasskeySectionProps) {
  /** 使っていた行やフォームがなくなったときに、フォーカスを移す見出し。 */
  const heading = useRef<HTMLHeadingElement>(null);
  const [status, setStatus] = useState("");
  const [alert, setAlert] = useState<OutcomeAlertMessage | null>(null);

  /** 操作を始める。前の操作の結果は消す。 */
  function start() {
    if (!exclusive.onStart()) return false;
    setStatus("");
    setAlert(null);
    return true;
  }

  return (
    <Card as="section" stack aria-labelledby="passkey-title">
      <SectionHeading id="passkey-title" ref={heading} tabIndex={-1} className={styles.focusTarget}>パスキー</SectionHeading>
      <p className={styles.help}>この端末の顔・指紋・PINなどでログインできます。学校の共用PCには登録しないでください。</p>
      <p className={styles.status} role="status" aria-live="polite">
        {status ? <><CheckIcon size={18} />{status}</> : null}
      </p>
      <OutcomeAlert alert={alert} />
      {passkeys.length > 0 ? (
        <ul className={styles.passkeys} aria-label="登録済みのパスキー">
          {passkeys.map((passkey) => (
            <PasskeyRow key={passkey.id} passkey={passkey} {...exclusive} onStart={start} onFailed={setAlert}
              onDeleted={() => {
                // 押したボタンが行ごとなくなるため、見出しへフォーカスを移す。
                flushSync(() => {
                  onDeleted(passkey.id);
                  setStatus(`「${passkey.name}」を削除しました。`);
                });
                heading.current?.focus();
              }} />
          ))}
        </ul>
      ) : (
        <EmptyState headingLevel={3} title="登録済みのパスキーはありません。" />
      )}
      {supported === null ? null : !supported ? (
        <p className={styles.help}>このブラウザーはパスキーに対応していないため、登録できません。</p>
      ) : passkeys.length >= maxPasskeys ? (
        <p className={styles.help}>
          登録できるのは{maxPasskeys}件までです。新しく登録するには、使っていないパスキーを削除してください。
        </p>
      ) : !recentLogin ? (
        <div className={styles.guidance}>
          <p className={styles.help}>登録するには、もう一度ログインしてください。</p>
          <Relogin {...relogin} />
        </div>
      ) : (
        <RegistrationForm {...exclusive} heading={heading} onStart={start} onFinished={(outcome, name) => {
          switch (outcome.kind) {
            case "registered":
              flushSync(() => {
                onRegistered({ id: outcome.id, name, createdAt: new Date().toISOString() });
                setStatus(`「${name}」を登録しました。次からは「パスキーでログイン」を使えます。`);
              });
              return;
            case "cancelled":
              return;
            case "login-again":
              onLoginExpired();
              break;
          }
          setAlert(registrationMessage(outcome.kind));
        }} />
      )}
    </Card>
  );
}

const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeZone: "Asia/Tokyo" });

function PasskeyRow({ passkey, disabled, onStart, onSettled, onDeleted, onFailed }: Exclusive & {
  passkey: Passkey;
  onDeleted: () => void;
  onFailed: (alert: OutcomeAlertMessage) => void;
}) {
  const [asking, setAsking] = useState(false);
  const { sending, submit } = useKeyedRequest(
    `/api/v1/me/passkeys/${encodeURIComponent(passkey.id)}/deletion`,
    (status, body) => submitOutcome(status, body, ["deleted"]),
  );

  async function remove() {
    setAsking(false);
    if (!onStart()) return;
    const outcome = await submit({ confirmed: true });
    onSettled();
    if (!outcome) return;
    if (outcome.kind === "done") onDeleted();
    else onFailed(outcomeMessage(outcome.kind, "パスキーの削除"));
  }

  return (
    <li className={styles.passkey}>
      <div>
        <p className={styles.passkeyName}>{passkey.name}</p>
        <p className={styles.help}>
          登録日：<time dateTime={passkey.createdAt}>{dateFormat.format(new Date(passkey.createdAt))}</time>
        </p>
      </div>
      {/* 失敗したときに押し直せるよう、送信中もフォーカスを保つ。 */}
      <Button type="button" variant="dangerQuiet" aria-label={`「${passkey.name}」を削除`} aria-haspopup="dialog"
        disabled={disabled} aria-disabled={sending || undefined} onClick={() => { if (!sending) setAsking(true); }}>
        {sending ? "削除中…" : "削除"}
      </Button>
      <ConfirmDialog open={asking} title="パスキーを削除しますか？" confirmLabel="削除する"
        onClose={() => setAsking(false)} onConfirm={() => void remove()}>
        <p className={styles.dialogSubject}>対象：{passkey.name}</p>
        <p>このパスキーではログインできなくなります。端末に残ったパスキーは、端末の設定で削除してください。</p>
      </ConfirmDialog>
    </li>
  );
}

function nameError(name: string): string {
  if (!name) return "パスキーの名前を入力してください。";
  // サーバーと同じく、文字数はコードポイントで数える。
  return [...name].length > passkeyNameMaxLength ? `パスキーの名前は${passkeyNameMaxLength}文字以内で入力してください。` : "";
}

function RegistrationForm({ heading, disabled, onStart, onSettled, onFinished }: Exclusive & {
  heading: RefObject<HTMLHeadingElement | null>;
  onFinished: (outcome: PasskeyRegistrationOutcome, name: string) => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [registering, setRegistering] = useState(false);

  // 10件に達したときや10分を過ぎたときは、フォームごとなくなる。使っている途中だったら、見出しへフォーカスを移す。
  useLayoutEffect(() => {
    const [element, fallback] = [form.current, heading.current];
    return () => {
      if (element?.contains(document.activeElement)) fallback?.focus();
    };
  }, [heading]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (registering || disabled) return;
    const trimmed = name.trim();
    const invalid = nameError(trimmed);
    setError(invalid);
    if (invalid) {
      input.current?.focus();
      return;
    }
    if (!onStart()) return;
    setRegistering(true);
    const outcome = await registerPasskey(trimmed);
    setRegistering(false);
    onSettled();
    if (outcome.kind === "registered") setName("");
    onFinished(outcome, trimmed);
  }

  return (
    <form ref={form} className={styles.registration} onSubmit={submit} noValidate aria-labelledby="passkey-title" aria-busy={registering}>
      <Field>
        <FieldLabel htmlFor={`${id}-name`} required>パスキーの名前</FieldLabel>
        <TextInput ref={input} id={`${id}-name`} name="name" type="text" autoComplete="off" value={name} readOnly={registering}
          disabled={disabled} aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }} />
        <FieldHint id={`${id}-hint`}>1〜{passkeyNameMaxLength}文字。端末を見分けるための名前です。例：自分のスマートフォン</FieldHint>
        {error ? <FieldError id={`${id}-error`} role="alert">{error}</FieldError> : null}
      </Field>
      {/* 端末側で取り消したときに押し直せるよう、登録中もフォーカスを保つ。 */}
      <Button type="submit" variant="secondary" disabled={disabled} aria-disabled={registering || undefined}>
        {registering ? "登録中…" : "パスキーを登録"}
      </Button>
    </form>
  );
}
