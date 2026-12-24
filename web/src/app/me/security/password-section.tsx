"use client";

import { useState, type ComponentProps } from "react";
import { PasswordChangeForm } from "@/components/account/PasswordChangeForm";
import { CheckIcon } from "@/components/icons/Icons";
import { Card, SectionHeading } from "@/components/ui";
import styles from "./page.module.css";
import { Relogin } from "./relogin";

type PasswordSectionProps = {
  username: string;
  currentPasswordRequired: boolean;
  onCurrentPasswordRequired: () => void;
  /** 現在のパスワードが分からない人への、パスキーでログインし直す案内。使えないときは null。 */
  relogin: ComponentProps<typeof Relogin> | null;
  disabled: boolean;
  onStart: () => boolean;
  onSettled: () => void;
};

/** パスワードの変更（GE-07）。変更した後も同じ画面に残り、結果を表示する。 */
export function PasswordSection({
  username, currentPasswordRequired, onCurrentPasswordRequired, relogin, disabled, onStart, onSettled,
}: PasswordSectionProps) {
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
        currentPasswordRequired={currentPasswordRequired}
        onCurrentPasswordRequired={onCurrentPasswordRequired}
        disabled={disabled}
        onStart={() => {
          if (!onStart()) return false;
          setChanged(false);
          return true;
        }}
        onSettled={onSettled}
        onChanged={() => setChanged(true)}
      />
      {relogin ? (
        <div className={styles.guidance}>
          <p className={styles.help}>現在のパスワードが分からない場合は、パスキーでログインし直してください。</p>
          <Relogin {...relogin} />
        </div>
      ) : null}
    </Card>
  );
}
