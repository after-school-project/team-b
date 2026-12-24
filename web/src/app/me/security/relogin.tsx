"use client";

import { useState } from "react";
import { loginPathFor } from "@/auth/return-to";
import { requestSignOut, signOutError } from "@/auth/sign-out";
import { Button } from "@/components/ui";
import styles from "./page.module.css";

type ReloginProps = {
  disabled: boolean;
  /** ログアウトを始めてよいか。パスワードの変更などと同時に進めない。 */
  onStart: () => boolean;
  onFailed: () => void;
};

/**
 * 「ログアウトしてログインし直す」。ログアウトの成功を確認してからログイン画面へ移り、ログイン後はこの画面へ戻る。
 * 失敗したら移動せず、近くにエラーを示して再試行できるようにする。
 */
export function Relogin({ disabled, onStart, onFailed }: ReloginProps) {
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    if (signingOut || !onStart()) return;
    setSigningOut(true);
    setFailed(false);
    if (await requestSignOut()) {
      window.location.replace(loginPathFor("/me/security"));
      return;
    }
    setSigningOut(false);
    setFailed(true);
    onFailed();
  }

  return (
    <div className={styles.relogin}>
      {failed ? <p className={styles.error} role="alert">{signOutError}</p> : null}
      {/* 失敗したときに再試行できるよう、送信中もフォーカスを保つ。 */}
      <Button type="button" variant="secondary" disabled={disabled} aria-disabled={signingOut || undefined} onClick={signOut}>
        {signingOut ? "ログアウト中…" : "ログアウトしてログインし直す"}
      </Button>
    </div>
  );
}
