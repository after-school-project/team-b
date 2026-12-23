"use client";

import { useState, type ComponentPropsWithRef } from "react";
import { EyeIcon, EyeOffIcon } from "@/components/icons/Icons";
import { Button, TextInput, VisuallyHidden } from "@/components/ui";
import styles from "./PasswordInputRow.module.css";

type PasswordInputRowProps = Omit<ComponentPropsWithRef<"input">, "type" | "className" | "id"> & {
  id: string;
  /** 同じ画面にパスワードの欄が複数あるとき、切り替えのボタンの名前に添える項目名。 */
  label?: string;
};

/** パスワードの入力欄。内側の右端に、アイコンと文字の表示切り替えを置く（docs/DESIGN.md §8.2）。 */
export function PasswordInputRow({ id, label, disabled, ...props }: PasswordInputRowProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className={styles.row}>
      <TextInput {...props} id={id} disabled={disabled} type={visible ? "text" : "password"} className={styles.input} />
      <Button
        variant="quiet"
        className={styles.toggle}
        type="button"
        aria-controls={id}
        disabled={disabled}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeOffIcon size={20} /> : <EyeIcon size={20} />}
        {visible ? "非表示" : "表示"}
        {label ? <VisuallyHidden>（{label}）</VisuallyHidden> : null}
      </Button>
    </div>
  );
}
