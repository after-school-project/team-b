"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useFocusedFieldError } from "@/app/focused-field-error";
import { entryMainId } from "@/app/login/entry-layout";
import loginStyles from "@/app/login/page.module.css";
import { useKeyedRequest } from "@/app/use-keyed-request";
import { setupPasswordHint } from "@/auth/password-rules";
import { requestSignOut, signOutError } from "@/auth/sign-out";
import { PasswordField } from "@/components/account/PasswordField";
import { validateNewPassword } from "@/components/account/password-change-outcome";
import { Button, buttonClassName, VisuallyHidden } from "@/components/ui";
import styles from "./setup-form.module.css";
import { checkOutcome, setupOutcome, tokenFrom, type CheckOutcome, type SetupOutcome } from "./setup-outcome";

type View =
  | { name: "checking" }
  /** リンクが使えるか確認できなかった。使えないリンクとは分けて、再試行を示す。 */
  | { name: "error"; message: string }
  /** `token` は、この入力欄で設定するリンクのもの。画面には表示しない。 */
  | { name: "input"; username: string; token: string }
  | { name: "done"; username: string }
  | { name: "unusable" };

const emptyInput = { newPassword: "", confirmation: "" };
type Input = typeof emptyInput;

async function checkLink(token: string, signal: AbortSignal): Promise<CheckOutcome> {
  try {
    const response = await fetch("/api/v1/password-setup/check", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ token }),
      signal,
    });
    return checkOutcome(response.status, await response.json().catch(() => null), response.headers.get("Retry-After"));
  } catch {
    return { kind: "unconfirmed" };
  }
}

/** 設定用リンクの確認 → 新しいパスワードの入力 → 完了（AU-06。docs/DESIGN.md §9.25）。自動ではログインしない。 */
export function SetupForm() {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  /** 今の画面が表している、アドレスの `#` 以降。 */
  const openedHash = useRef("");
  /** 今のリンクのトークン。画面には表示しない。形が違うリンクでは null。設定が済んだら消す。 */
  const token = useRef<string | null>(null);
  const checking = useRef<AbortController | null>(null);
  const [view, setView] = useState<View>({ name: "checking" });

  /** 画面を切り替え、変わったことが伝わるよう、新しい見出しへフォーカスを移す。 */
  const show = useCallback((next: View) => {
    flushSync(() => setView(next));
    heading.current?.focus();
  }, []);

  const check = useCallback(async () => {
    checking.current?.abort();
    const value = token.current;
    const controller = new AbortController();
    checking.current = controller;
    // 形が違うリンクは、送らずに使えないリンクとして扱う。
    const outcome = await (value ? checkLink(value, controller.signal) : null);
    if (controller.signal.aborted) return;
    if (!value || !outcome || outcome.kind === "unusable") {
      show({ name: "unusable" });
      return;
    }
    switch (outcome.kind) {
      case "usable":
        show({ name: "input", username: outcome.username, token: value });
        break;
      case "limited":
        show({ name: "error", message: `アクセスが集中しています。約${outcome.minutes}分後にもう一度お試しください。` });
        break;
      case "unconfirmed":
        show({ name: "error", message: "リンクを確認できませんでした。通信の状態を確認して、もう一度お試しください。" });
        break;
    }
  }, [show]);

  /** 前の画面と入力を捨てて、確認し直す。 */
  const recheck = useCallback(() => {
    setView({ name: "checking" });
    void check();
  }, [check]);

  const readLink = useCallback(() => {
    openedHash.current = window.location.hash;
    token.current = tokenFrom(window.location.hash);
  }, []);

  /**
   * 開いたままのタブで別の設定用リンクを開くと、`#` の後ろだけが変わり、読み込み直されない。
   * 別の人のパスワードを決めないよう、形が違うリンクでも、前のリンクと入力を捨てて切り替える。
   */
  const followLink = useCallback(() => {
    const { hash } = window.location;
    // 「本文へ移動」と、そこから戻る操作は、リンクの切り替えではない。
    if (hash === `#${entryMainId}` || hash === openedHash.current) return;
    readLink();
    recheck();
  }, [readLink, recheck]);

  useEffect(() => {
    readLink();
    void check();
    window.addEventListener("hashchange", followLink);
    return () => {
      window.removeEventListener("hashchange", followLink);
      checking.current?.abort();
    };
  }, [readLink, check, followLink]);

  /** 送った設定の応答が、今のリンクのものか。hashchange の通知より先に応答が届いても、新しいリンクを優先する。 */
  function isCurrent(sent: string) {
    followLink();
    return token.current === sent;
  }

  function finish(username: string) {
    token.current = null;
    openedHash.current = "";
    // アドレスと履歴に、使用済みのトークンを残さない。
    window.history.replaceState(null, "", window.location.pathname);
    show({ name: "done", username });
  }

  function page(title: string, lead: ReactNode, content?: ReactNode) {
    return (
      <>
        <header className={loginStyles.header}>
          <p className={loginStyles.eyebrow} aria-hidden="true">PASSWORD</p>
          <h1 id={headingId} ref={heading} tabIndex={-1} className={loginStyles.title}>{title}</h1>
          <p className={loginStyles.lead}>{lead}</p>
        </header>
        {content}
      </>
    );
  }

  switch (view.name) {
    case "checking":
      return page("パスワードの設定", <span role="status">リンクを確認しています…</span>);
    case "error":
      return page("パスワードの設定", "リンクはまだ使用済みになっていません。", (
        <div className={loginStyles.form}>
          <p className={loginStyles.formError} role="alert">{view.message}</p>
          <Button type="button" pill onClick={recheck}>もう一度確認する</Button>
        </div>
      ));
    case "input":
      return page("パスワードの設定", "ログインに使うパスワードを、自分で決めてください。", (
        <PasswordInputForm key={view.token} username={view.username} token={view.token} labelledBy={headingId}
          isCurrent={() => isCurrent(view.token)} onSet={() => finish(view.username)} onUnusable={() => show({ name: "unusable" })} />
      ));
    case "done":
      return page("パスワードを設定しました", "次からは、このログインIDと、決めたパスワードでログインします。", (
        <Done username={view.username} />
      ));
    case "unusable":
      return page("このリンクは使えません", "期限が切れたか、使用済みか、新しいリンクが発行されています。", (
        <div className={loginStyles.form}>
          <ul className={styles.guide}>
            <li>パスワードを設定した人は、ログイン画面からログインしてください。</li>
            <li>まだ設定していない人は、学校へ連絡して、新しいリンクを受け取ってください。</li>
          </ul>
          <Link href="/login" className={buttonClassName({ variant: "secondary", pill: true })}>ログイン画面へ</Link>
        </div>
      ));
  }
}

function LoginId({ username }: { username: string }) {
  return (
    <dl className={styles.loginId}>
      <dt>ログインID</dt>
      <dd>{username}</dd>
    </dl>
  );
}

function PasswordInputForm({ username, token, labelledBy, isCurrent, onSet, onUnusable }: {
  username: string;
  token: string;
  labelledBy: string;
  /** 応答を待つ間に、別のリンクへ切り替わっていないか。 */
  isCurrent: () => boolean;
  onSet: () => void;
  onUnusable: () => void;
}) {
  const formId = useId();
  const [input, setInput] = useState<Input>(emptyInput);
  const [errors, setErrors] = useState<Partial<Record<keyof Input, string>>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const focusedError = useFocusedFieldError();
  // 設定できたか確認できないときは、入力を変えずに送り直すと、同じ再送キーで結果を確かめる。
  const { sending, submit } = useKeyedRequest<SetupOutcome>("/api/v1/password-setup", setupOutcome);

  /** エラーを表示し、最初の誤りの欄へフォーカスを移す。 */
  function showErrors(found: Partial<Record<keyof Input, string>>) {
    const first = found.newPassword ? "newPassword" : "confirmation";
    flushSync(() => {
      setErrors(found);
      setNotice("入力内容を確認してください。");
      focusedError.update(`${formId}-${first}`, found[first]);
    });
    document.getElementById(`${formId}-${first}`)?.focus();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const found = validateNewPassword(input, username);
    if (Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }
    setErrors({});
    setNotice(null);
    focusedError.update();
    const outcome = await submit({ token, newPassword: input.newPassword });
    // 前のリンクの遅れた応答で、新しいリンクの画面を変えない。
    if (!isCurrent()) return;
    switch (outcome?.kind) {
      case "set":
        onSet();
        break;
      case "unusable":
        onUnusable();
        break;
      case "invalid":
        showErrors(outcome.errors);
        break;
      case "limited":
        setNotice(`アクセスが集中しています。約${outcome.minutes}分後にもう一度お試しください。`);
        break;
      case "unconfirmed":
        setNotice("設定できたか確認できませんでした。入力を変えずにもう一度「パスワードを設定する」を押すと、同じ設定として確認します。");
        break;
      case "failed":
        setNotice("設定できませんでした。時間をおいてもう一度お試しください。");
        break;
    }
  }

  function field(name: keyof Input, label: string, hint?: string) {
    return (
      <PasswordField id={`${formId}-${name}`} name={name} label={label} hint={hint} autoComplete="new-password"
        value={input[name]} error={errors[name]} disabled={sending} onChange={(value) => {
          setInput((current) => ({ ...current, [name]: value }));
          setErrors((current) => ({ ...current, [name]: undefined }));
        }} />
    );
  }

  return (
    // method="post": JavaScript が動く前に送信されても、パスワードを URL に含めない。
    <form className={loginStyles.form} method="post" onSubmit={onSubmit} noValidate aria-labelledby={labelledBy}>
      {notice ? (
        <p key={focusedError.attempt} className={loginStyles.formError} role="alert">
          {notice}
          {focusedError.message ? <VisuallyHidden>{focusedError.message}</VisuallyHidden> : null}
        </p>
      ) : null}
      <LoginId username={username} />
      {/* パスワード管理ソフトが、ログインIDと組で保存するための欄。表示も読み上げもしない。 */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      {field("newPassword", "新しいパスワード", setupPasswordHint)}
      {field("confirmation", "新しいパスワード（確認）")}
      <Button type="submit" pill className={loginStyles.submit} pending={sending}>{sending ? "設定中…" : "パスワードを設定する"}</Button>
    </form>
  );
}

/** 設定が済んだ案内。別のアカウントでログイン中だと、ログイン画面から元の画面へ戻されるため、ログアウトしてから移る。 */
function Done({ username }: { username: string }) {
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState(false);

  async function openLogin() {
    if (leaving) return;
    setLeaving(true);
    setError(false);
    if (await requestSignOut()) {
      // 前のアカウントの画面の控えを残さないよう、読み込み直して移る。
      window.location.replace("/login");
      return;
    }
    setLeaving(false);
    setError(true);
  }

  return (
    <div className={loginStyles.form}>
      <LoginId username={username} />
      <p className={styles.help}>ログインIDは控えておいてください。このリンクはもう使えません。</p>
      {error ? <p className={loginStyles.formError} role="alert">{signOutError}</p> : null}
      <Button type="button" pill aria-disabled={leaving || undefined} onClick={openLogin}>
        {leaving ? "移動中…" : "ログイン画面へ"}
      </Button>
    </div>
  );
}
