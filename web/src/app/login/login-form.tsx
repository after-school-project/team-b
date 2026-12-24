"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { signInWithPasskey, usePasskeySupport } from "@/auth/passkey-client";
import { requestSignOut, signOutError as logoutError } from "@/auth/sign-out";
import { passwordLengthError } from "@/auth/password-rules";
import { PasswordChangeForm } from "@/components/account/PasswordChangeForm";
import { PasswordInputRow } from "@/components/account/PasswordInputRow";
import { retryAfterMinutes } from "@/components/account/password-change-outcome";
import { useEarlyInput } from "@/components/account/use-early-input";
import { Button, Field, FieldError, FieldLabel, TextInput } from "@/components/ui";
import styles from "./page.module.css";

const authenticationError =
  "ログインできませんでした。ログインIDとパスワードを確認し、時間をおいてもう一度お試しください。";
/** 発行済みのIDかどうかに触れず、待つ時間の目安だけを示す（§9.1）。 */
const limitedError = (minutes: number) =>
  `試行回数が多いため、しばらくログインできません。約${minutes}分後にもう一度お試しください。`;
/** 端末側の失敗も含め、原因を区別しない（§9.1）。 */
const passkeyError = "パスキーでログインできませんでした。IDとパスワードでログインしてください。";
const processingError = "ログイン処理を完了できませんでした。時間をおいてもう一度お試しください。";

type LoginFormProps = {
  returnTo: string;
};

type FieldErrors = {
  username?: string;
  password?: string;
};

/** 認証の結果。`error` は失敗の案内で、端末側で取り消したときは空にして入力の状態に戻す。 */
type SignInResult = { signedIn: true } | { signedIn: false; error: string };

type View = "form" | "checking" | "not-ready" | "suspended" | "logout-required" | "password-change";

/** `GET /api/v1/me` の結果から判定した利用状態。 */
type Access =
  | { kind: "unauthenticated" }
  | { kind: "active" }
  | { kind: "not-ready" }
  | { kind: "suspended"; publicReason: string }
  | { kind: "password-change"; username: string }
  | { kind: "unknown" };

type MeResponse = {
  data?: {
    access?: unknown;
    publicReason?: unknown;
    username?: unknown;
  };
  error?: {
    code?: unknown;
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMeResponse(value: unknown): MeResponse {
  if (!isRecord(value)) return {};

  const data = isRecord(value.data)
    ? { access: value.data.access, publicReason: value.data.publicReason, username: value.data.username }
    : undefined;
  const error = isRecord(value.error) ? { code: value.error.code } : undefined;
  return { data, error };
}

async function readMeResponse(response: Response): Promise<MeResponse> {
  try {
    return parseMeResponse(await response.json());
  } catch {
    return {};
  }
}

function validate(username: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!username) errors.username = "ログインIDを入力してください";
  else if (!/^[a-z0-9_]{3,30}$/.test(username)) {
    errors.username = "ログインIDは小文字英数字とアンダースコアの3〜30文字で入力してください。";
  }

  // 認証サーバー（Better Auth）と同じく、文字数は String#length（UTF-16 単位）で数える。
  if (!password) errors.password = "パスワードを入力してください";
  else if (passwordLengthError(password)) {
    errors.password = "パスワードは12〜128文字で入力してください。";
  }

  return errors;
}

async function signInWithPassword(username: string, password: string): Promise<SignInResult> {
  const response = await fetch("/api/auth/sign-in/username", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (response.ok) return { signedIn: true };
  if (response.status === 401) return { signedIn: false, error: authenticationError };
  if (response.status === 429) {
    return { signedIn: false, error: limitedError(retryAfterMinutes(response.headers.get("Retry-After"))) };
  }
  return { signedIn: false, error: processingError };
}

async function fetchAccess(signal?: AbortSignal): Promise<Access> {
  const response = await fetch("/api/v1/me", { signal, cache: "no-store" });
  if (response.status === 401) return { kind: "unauthenticated" };

  const me = await readMeResponse(response);
  if (response.status === 403 && me.error?.code === "ACCOUNT_NOT_READY") return { kind: "not-ready" };
  if (response.ok && me.data?.access === "active") return { kind: "active" };
  if (
    response.ok &&
    me.data?.access === "suspended" &&
    typeof me.data.publicReason === "string" &&
    me.data.publicReason.trim()
  ) {
    return { kind: "suspended", publicReason: me.data.publicReason };
  }
  if (response.ok && me.data?.access === "password_change_required" && typeof me.data.username === "string") {
    return { kind: "password-change", username: me.data.username };
  }
  // 5xx・想定外の形式など、利用状態を確認できない。
  return { kind: "unknown" };
}

export default function LoginForm({ returnTo }: LoginFormProps) {
  const router = useRouter();
  /**
   * ログインまたはログアウトの要求が進行中か。両方を同時に進めると、先に送ったログアウトの応答で
   * 直後のログインのセッション Cookie が失効するため、どちらか一方だけを進める。
   */
  const authRequestInFlight = useRef(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const form = useEarlyInput(["username", "password"], (name, value) => {
    if (name === "username") setUsername(value);
    else setPassword(value);
  });
  /** パスワードの欄を空にしたときに変え、欄を作り直して表示の切り替えも既定（非表示）に戻す。 */
  const [passwordFieldKey, setPasswordFieldKey] = useState(0);
  /** 仮パスワードの変更が必要な本人のログインID（`/me` の応答の値）。 */
  const [changeUsername, setChangeUsername] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  /** 「ログアウト」を押して失敗したときのエラー。再試行する「ログアウト」の近く（案内の中）に出す。 */
  const [signOutError, setSignOutError] = useState("");
  const [publicReason, setPublicReason] = useState("");
  const [view, setView] = useState<View>("form");
  const passkeySupported = usePasskeySupport();
  /** パスキーでのログインを進めているか（`view` は `checking`）。 */
  const [usingPasskey, setUsingPasskey] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  /** 仮パスワードの変更を送信中か。 */
  const [changing, setChanging] = useState(false);
  /** 利用状態を取得できず、セッションが残っている可能性がある（フォームと合わせてログアウトの導線を出す）。 */
  const [sessionUnknown, setSessionUnknown] = useState(false);
  /** 進行中の既存セッション確認。完了すると null に戻る。 */
  const sessionCheck = useRef<AbortController | null>(null);

  const showPasswordChange = useCallback((loginId: string) => {
    setFormError("");
    setSessionUnknown(false);
    setChangeUsername(loginId);
    setView("password-change");
  }, []);

  // 押したボタンがなくなるため、フォームが切り替わったことが伝わるように見出しへフォーカスを移す。
  useEffect(() => {
    if (view === "password-change") heading.current?.focus();
  }, [view]);

  /** 既存セッションの利用状態を確認し、停止中・利用準備中は案内とログアウト、仮パスワードなら変更フォーム、有効なら戻り先へ移動する。 */
  const checkExistingSession = useCallback(() => {
    const controller = new AbortController();
    sessionCheck.current = controller;

    fetchAccess(controller.signal)
      .catch((): Access => ({ kind: "unknown" }))
      .then((access) => {
        if (controller.signal.aborted) return;
        if (access.kind === "active") {
          router.replace(returnTo);
        } else if (access.kind === "not-ready") {
          setFormError("");
          setView("not-ready");
        } else if (access.kind === "suspended") {
          setFormError("");
          setPublicReason(access.publicReason);
          setView("suspended");
        } else if (access.kind === "password-change") {
          showPasswordChange(access.username);
        } else {
          // 未認証ならフォームだけ。確認できない場合は、残ったセッションを失効できるようにログアウトも出す。
          setSessionUnknown(access.kind === "unknown");
        }
      })
      .finally(() => {
        if (sessionCheck.current === controller) sessionCheck.current = null;
      });

    return controller;
  }, [returnTo, router, showPasswordChange]);

  // 入口の表示時に確認する（停止案内やログアウトの再試行を再読み込みしても導線を残す）。
  useEffect(() => {
    const controller = checkExistingSession();
    return () => controller.abort();
  }, [checkExistingSession]);

  function clearPassword() {
    setPassword("");
    setPasswordFieldKey((current) => current + 1);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (authRequestInFlight.current) return;
    const errors = validate(username, password);
    setFieldErrors(errors);
    setFormError("");
    setSignOutError("");
    if (Object.keys(errors).length > 0) return;
    void signIn(() => signInWithPassword(username, password), authenticationError);
  }

  async function submitPasskey() {
    if (authRequestInFlight.current) return;
    setFieldErrors({});
    setFormError("");
    setSignOutError("");
    setUsingPasskey(true);
    await signIn(async () => {
      const { kind } = await signInWithPasskey();
      return kind === "signed-in" ? { signedIn: true } : { signedIn: false, error: kind === "cancelled" ? "" : passkeyError };
    }, passkeyError);
    setUsingPasskey(false);
  }

  /** 認証してから利用状態を確かめ、戻り先へ移動するか、状態に応じた案内を出す。ログインの方法によらず同じにする。 */
  async function signIn(authenticate: () => Promise<SignInResult>, unauthenticatedError: string) {
    authRequestInFlight.current = true;
    // 確認中の結果で、これから行うログインの結果を上書きしない。認証に失敗したら確認をやり直す。
    const interruptedCheck = sessionCheck.current !== null;
    sessionCheck.current?.abort();
    setView("checking");
    let signedIn = false;

    function failBeforeSignIn(message: string) {
      setView("form");
      setFormError(message);
      // 認証に失敗しても既存のセッションは残るため、中断した確認を再開する。
      if (interruptedCheck) checkExistingSession();
    }

    async function failAfterSignIn() {
      if (await requestSignOut()) {
        setView("form");
        setFormError(processingError);
        return;
      }
      // セッションを失効できたか確認できないため、ログアウトの再試行を残す。
      setView("logout-required");
      setFormError(logoutError);
    }

    try {
      const result = await authenticate();
      if (!result.signedIn) {
        failBeforeSignIn(result.error);
        return;
      }

      signedIn = true;
      setSessionUnknown(false);
      clearPassword();
      const access = await fetchAccess();
      if (access.kind === "unauthenticated") {
        setView("form");
        setFormError(unauthenticatedError);
        return;
      }
      if (access.kind === "not-ready") {
        setView("not-ready");
        return;
      }
      if (access.kind === "active") {
        router.replace(returnTo);
        return;
      }
      if (access.kind === "suspended") {
        setPublicReason(access.publicReason);
        setView("suspended");
        return;
      }
      if (access.kind === "password-change") {
        showPasswordChange(access.username);
        return;
      }

      // 利用状態を確認できない場合はセッションを残さない。
      await failAfterSignIn();
    } catch {
      if (signedIn) {
        await failAfterSignIn();
      } else {
        failBeforeSignIn(processingError);
      }
    } finally {
      authRequestInFlight.current = false;
    }
  }

  async function signOut() {
    if (authRequestInFlight.current) return;
    authRequestInFlight.current = true;
    setLoggingOut(true);
    setFormError("");
    setSignOutError("");
    try {
      if (!(await requestSignOut())) {
        setSignOutError(logoutError);
        return;
      }
      setUsername("");
      clearPassword();
      setChangeUsername("");
      setPublicReason("");
      setSessionUnknown(false);
      setView("form");
      router.replace("/login");
    } finally {
      authRequestInFlight.current = false;
      setLoggingOut(false);
    }
  }

  /** 見出しとフォーム（または案内）、下の忘れた場合の案内。変更フォームでは、使える操作を変更とログアウトだけにするため案内を出さない。 */
  function panel(content: ReactNode) {
    const changing = view === "password-change";
    return (
      <>
        <header className={styles.header}>
          <p className={styles.eyebrow} aria-hidden="true">
            SIGN IN
          </p>
          <h1 id="login-title" ref={heading} tabIndex={changing ? -1 : undefined} className={styles.title}>
            {changing ? "パスワードの変更" : "ログイン"}
          </h1>
          <p className={styles.lead}>
            {changing
              ? "仮のパスワードでログインしています。続けるには、新しいパスワードを設定してください。"
              : "学校から配布されたログインIDでログインします。"}
          </p>
        </header>
        {content}
        {/* 忘れた場合の案内（AU-01）。申請のフォームは置かない。窓口の具体名は、学校と協議して決まるまで「学校の窓口」とする。 */}
        {changing ? null : (
          <details className={styles.help}>
            <summary>パスワードを忘れた場合</summary>
            <dl>
              <dt>パスキーを登録している場合</dt>
              <dd>
                パスキーでログインし、「ログインとセキュリティ」で新しいパスワードを設定してください。ログインから10分以内なら、現在のパスワードは不要です。
              </dd>
              <dt>パスキーを登録していない場合</dt>
              <dd>
                学校の窓口で本人確認を受けてください。新しいパスワードを自分で決めるための「設定用リンク」を受け取れます。
              </dd>
            </dl>
            <p>ログインIDが分からない場合や、ログインできない場合も、学校の窓口へ連絡してください。</p>
          </details>
        )}
      </>
    );
  }

  function accountNotice(title: string, body?: ReactNode) {
    // ログイン処理の後の自動ログアウトの失敗（formError）と「ログアウト」の失敗（signOutError）を、どちらもボタンの上に出す。
    const noticeError = formError || signOutError;
    return panel(
      <section className={styles.notice} aria-labelledby="account-notice-title">
        <div role="status">
          <h2 id="account-notice-title" className={styles.noticeTitle}>
            {title}
          </h2>
        </div>
        {body}
        {noticeError && (
          <p className={styles.formError} role="alert">
            {noticeError}
          </p>
        )}
        <Button variant="secondary" type="button" onClick={signOut} disabled={loggingOut}>
          {loggingOut ? "ログアウト中..." : "ログアウト"}
        </Button>
      </section>,
    );
  }

  const fieldErrorCount = Object.values(fieldErrors).filter(Boolean).length;
  const checking = view === "checking";
  // ログアウトの完了まではフォームも操作できないようにする。
  const formLocked = checking || loggingOut;

  // 利用停止中・利用準備中・ログイン処理を完了できなかったときは、案内とログアウトだけを出す（§9.1）。
  if (view === "not-ready") return accountNotice("このアカウントは利用準備中です。");
  if (view === "suspended") {
    return accountNotice("このアカウントは利用停止中です。", <p className={styles.reason}>{publicReason}</p>);
  }
  if (view === "logout-required") {
    return accountNotice(
      "ログイン処理を完了できませんでした。",
      <p className={styles.reason}>ログアウトしてから、もう一度ログインしてください。</p>,
    );
  }

  if (view === "password-change") {
    return panel(
      <PasswordChangeForm
        username={changeUsername}
        labelledBy="login-title"
        submitLabel="変更して続ける"
        fullWidth
        disabled={loggingOut}
        onStart={() => {
          // ログアウトと同時に進めない。
          if (authRequestInFlight.current) return false;
          authRequestInFlight.current = true;
          setSignOutError("");
          setChanging(true);
          return true;
        }}
        onSettled={() => {
          authRequestInFlight.current = false;
          setChanging(false);
        }}
        // 変更後のセッションはそのまま使えるため、再ログインせずに戻り先へ移動する。
        onChanged={() => router.replace(returnTo)}
      >
        {signOutError && (
          <p className={styles.formError} role="alert">
            {signOutError}
          </p>
        )}
        <Button variant="secondary" pill type="button" onClick={signOut} disabled={loggingOut || changing}>
          {loggingOut ? "ログアウト中..." : "ログアウト"}
        </Button>
      </PasswordChangeForm>,
    );
  }

  return panel(
    <>
      {sessionUnknown && (
        <section className={styles.notice} aria-labelledby="session-notice-title">
          <div role="status">
            <h2 id="session-notice-title" className={styles.noticeTitle}>
              利用状態を確認できませんでした。
            </h2>
          </div>
          <p className={styles.reason}>ログイン中のアカウントがある場合は、ログアウトしてからもう一度お試しください。</p>
          {signOutError && (
            <p className={styles.formError} role="alert">
              {signOutError}
            </p>
          )}
          <Button variant="secondary" type="button" onClick={signOut} disabled={loggingOut || checking}>
            {loggingOut ? "ログアウト中..." : "ログアウト"}
          </Button>
        </section>
      )}
      {/* method="post": JavaScript が動く前に送信されても、認証情報を URL に含めない。 */}
      <form ref={form} className={styles.form} method="post" onSubmit={submit} noValidate aria-labelledby="login-title">
        {fieldErrorCount > 1 && (
          <p className={styles.summary} role="alert">
            {fieldErrorCount}件の入力内容を確認してください。
          </p>
        )}

        <Field>
          <FieldLabel htmlFor="username" required>
            ログインID
          </FieldLabel>
          <TextInput
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            id="username"
            name="username"
            type="text"
            value={username}
            aria-invalid={Boolean(fieldErrors.username)}
            aria-describedby={fieldErrors.username ? "username-error" : undefined}
            disabled={formLocked}
            onChange={(event) => {
              setUsername(event.target.value);
              setFieldErrors((current) => ({ ...current, username: undefined }));
            }}
          />
          {fieldErrors.username && <FieldError id="username-error">{fieldErrors.username}</FieldError>}
        </Field>

        <Field>
          <FieldLabel htmlFor="password" required>
            パスワード
          </FieldLabel>
          <PasswordInputRow
            key={passwordFieldKey}
            autoComplete="current-password"
            id="password"
            name="password"
            value={password}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? "password-error" : undefined}
            disabled={formLocked}
            onChange={(event) => {
              setPassword(event.target.value);
              setFieldErrors((current) => ({ ...current, password: undefined }));
            }}
          />
          {fieldErrors.password && <FieldError id="password-error">{fieldErrors.password}</FieldError>}
        </Field>

        {formError && (
          <p className={styles.formError} role="alert">
            {formError}
          </p>
        )}

        <Button type="submit" pill className={styles.submit} disabled={formLocked}>
          {checking && !usingPasskey ? "確認中..." : "ログイン"}
        </Button>
      </form>
      {passkeySupported && (
        <div className={styles.alternative}>
          <p className={styles.separator}>または</p>
          {/* 端末側で取り消したときに押し直せるよう、確認中もフォーカスを保つ。 */}
          <Button
            type="button"
            variant="secondary"
            pill
            disabled={loggingOut || (checking && !usingPasskey)}
            aria-disabled={usingPasskey || undefined}
            onClick={submitPasskey}
          >
            {usingPasskey ? "確認中..." : "パスキーでログイン"}
          </Button>
        </div>
      )}
    </>,
  );
}
