"use client";

import { useRef, useState } from "react";
import { usePasskeySupport } from "@/auth/passkey-client";
import type { PasskeySettings } from "@/auth/passkey-rules";
import { PasskeySection } from "./passkey-section";
import { PasswordSection } from "./password-section";

type Operation = "password" | "passkey" | "sign-out";

/**
 * パスワードの変更とパスキー（GE-07）。どちらも「ログインから10分以内か」で使える操作が変わるため、状態を一緒に持つ。
 * 10分を過ぎたことは、サーバーが断った応答で分かったときにも画面へ反映する。
 */
export function SecuritySections({ username, settings }: { username: string; settings: PasskeySettings }) {
  const supported = usePasskeySupport();
  const [passkeys, setPasskeys] = useState(settings.passkeys);
  const [recentLogin, setRecentLogin] = useState(settings.recentLoginExpiresAt !== null);
  const [currentPasswordRequired, setCurrentPasswordRequired] = useState(settings.currentPasswordRequired);
  /** 進行中の操作。ログアウトとパスワードの変更などを、同時に進めない。 */
  const inFlight = useRef<Operation | null>(null);
  const [active, setActive] = useState<Operation | null>(null);

  function start(operation: Operation) {
    if (inFlight.current) return false;
    inFlight.current = operation;
    setActive(operation);
    return true;
  }

  function settle() {
    inFlight.current = null;
    setActive(null);
  }

  const blocked = (operation: Operation) => active !== null && active !== operation;
  const relogin = { disabled: blocked("sign-out"), onStart: () => start("sign-out"), onFailed: settle };

  function expireRecentLogin() {
    setRecentLogin(false);
    setCurrentPasswordRequired(true);
  }

  return (
    <>
      <PasswordSection username={username} currentPasswordRequired={currentPasswordRequired}
        onCurrentPasswordRequired={expireRecentLogin}
        disabled={blocked("password")} onStart={() => start("password")} onSettled={settle}
        // パスキーでログインし直せるのは、登録済みで、このブラウザーが対応しているときだけ。
        relogin={!recentLogin && passkeys.length > 0 && supported ? relogin : null} />
      <PasskeySection passkeys={passkeys} supported={supported} recentLogin={recentLogin} relogin={relogin}
        onRegistered={(passkey) => setPasskeys((current) => [...current, passkey])}
        onDeleted={(id) => setPasskeys((current) => current.filter((passkey) => passkey.id !== id))}
        onLoginExpired={expireRecentLogin}
        disabled={blocked("passkey")} onStart={() => start("passkey")} onSettled={settle} />
    </>
  );
}
