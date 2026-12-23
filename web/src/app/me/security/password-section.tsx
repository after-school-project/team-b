"use client";

import { useState } from "react";
import { PasswordChangeForm } from "@/components/account/PasswordChangeForm";
import { CheckIcon } from "@/components/icons/Icons";
import { Card, SectionHeading } from "@/components/ui";
import styles from "./page.module.css";

/** パスワードの変更（GE-07）。変更した後も同じ画面に残り、結果を表示する。 */
export function PasswordSection({ username }: { username: string }) {
  const [changed, setChanged] = useState(false);
  return (
    <Card as="section" stack aria-labelledby="password-title">
      <SectionHeading id="password-title">パスワードの変更</SectionHeading>
      <p className={styles.status} role="status" aria-live="polite">
        {changed ? <><CheckIcon size={18} />パスワードを変更しました。ほかの端末ではログアウトされます。</> : null}
      </p>
      <PasswordChangeForm
        username={username}
        labelledBy="password-title"
        submitLabel="変更する"
        onStart={() => {
          setChanged(false);
          return true;
        }}
        onChanged={() => setChanged(true)}
      />
    </Card>
  );
}
