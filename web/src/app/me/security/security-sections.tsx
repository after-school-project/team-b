"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useEffectEvent, useOptimistic, useRef, useState } from "react";
import { usePasskeySupport } from "@/auth/passkey-client";
import type { PasskeySettings } from "@/auth/passkey-rules";
import { PasskeySection } from "./passkey-section";
import { PasswordSection } from "./password-section";

type Passkeys = PasskeySettings["passkeys"];
type Operation = "password" | "passkey" | "sign-out";

/**
 * パスワードの変更とパスキー（GE-07）。どちらも「ログインから10分以内か」で使える操作が変わるため、状態を一緒に持つ。
 * 画面を開いたまま10分を過ぎたら表示を切り替える。使えるかどうかはサーバーが決めるため、断られて分かったときにも反映する。
 */
export function SecuritySections({ username, settings, recentLoginRemaining }: {
  username: string;
  settings: PasskeySettings;
  /** ログインから10分の期限までの残り（ミリ秒）。過ぎていれば null。端末の時計がずれていてもよいよう、時刻ではなく残りを受け取る。 */
  recentLoginRemaining: number | null;
}) {
  const supported = usePasskeySupport();
  const router = useRouter();
  // 登録・削除はすぐ一覧に示し、読み直しが終わったら、ほかの端末での変更も含むサーバーの一覧に置き換える。
  // 読み直しておけば、ほかの画面から「戻る」で戻ったときにも、変更前の一覧は出ない。
  const [passkeys, showPasskeys] = useOptimistic(settings.passkeys);
  function changePasskeys(change: (current: Passkeys) => Passkeys) {
    startTransition(() => {
      showPasskeys(change);
      router.refresh();
    });
  }
  const [recentLogin, setRecentLogin] = useState(recentLoginRemaining !== null);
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

  // 進行中の操作の表示は変えず、終わってから切り替える。
  useRecentLoginExpiry(settings.recentLoginExpiresAt, recentLoginRemaining, recentLogin && active === null, expireRecentLogin);

  return (
    <>
      <PasswordSection username={username} currentPasswordRequired={currentPasswordRequired}
        onCurrentPasswordRequired={expireRecentLogin}
        disabled={blocked("password")} onStart={() => start("password")} onSettled={settle}
        // パスキーでログインし直せるのは、登録済みで、このブラウザーが対応しているときだけ。
        relogin={!recentLogin && passkeys.length > 0 && supported ? relogin : null} />
      <PasskeySection passkeys={passkeys} supported={supported} recentLogin={recentLogin} relogin={relogin}
        onRegistered={(added) => changePasskeys((current) => [...current.filter(({ id }) => id !== added.id), added])}
        onDeleted={(deletedId) => changePasskeys((current) => current.filter(({ id }) => id !== deletedId))}
        onLoginExpired={expireRecentLogin}
        disabled={blocked("passkey")} onStart={() => start("passkey")} onSettled={settle} />
    </>
  );
}

/** 期限（サーバーの時刻）ごとの、この端末の時計での期限。「戻る」で前の内容が再利用されても、残りを数え直さない。 */
const deadlines = new Map<string, number>();

/**
 * ログインから10分の期限が来たら、`watching` の間に1回 `onExpired` を呼ぶ。
 * スリープ中やほかのタブを見ている間はタイマーが遅れるため、タブに戻ったときにも確かめる。
 */
function useRecentLoginExpiry(expiresAt: string | null, remaining: number | null, watching: boolean, onExpired: () => void) {
  const expire = useEffectEvent(onExpired);
  useEffect(() => {
    if (!watching) return;
    // null は、開いた後の読み直しで、サーバーが期限を過ぎたと答えたとき。
    const deadline = expiresAt === null ? 0 : deadlines.get(expiresAt) ?? Date.now() + (remaining ?? 0);
    if (expiresAt !== null) deadlines.set(expiresAt, deadline);
    let timer = setTimeout(check, deadline - Date.now());
    function check() {
      clearTimeout(timer);
      const left = deadline - Date.now();
      if (left > 0) timer = setTimeout(check, left);
      else expire();
    }
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [expiresAt, remaining, watching]);
}
