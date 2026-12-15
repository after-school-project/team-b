"use client";

import { countCharacters } from "@/profile/limits";
import { reasonMaxLength } from "@/api/input-limits";
import { Field, FieldError, FieldHint, FieldLabel, TextArea } from "@/components/ui";

/** 理由の入力の案内。空白だけの入力と、コードポイントで上限を超える入力を送信前に示す（API設計書 §3 Reason）。 */
export function reasonError(reason: string, label: string): string | null {
  if (reason.trim() === "") return `${label}を入力してください。`;
  // 送信時にLFへ正規化される改行は1文字として数える。
  if (countCharacters(reason.replaceAll("\r\n", "\n")) > reasonMaxLength) {
    return `${label}は${reasonMaxLength}文字以内で入力してください。`;
  }
  return null;
}

export function ReasonField({ id, label, required, help, value, error, disabled, onChange }: {
  id: string;
  label: string;
  /** 必須のときの札の文言（「必須」「却下時は必須」）。省くと「任意」の札にする。 */
  required?: string;
  help: string;
  value: string;
  error: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field relaxed>
      <FieldLabel htmlFor={id} required={required} optional={!required}>{label}</FieldLabel>
      {/* maxLength はUTF-16単位で切り詰めるため付けない。文字数はサーバーと同じコードポイントで確認する。 */}
      <TextArea
        id={id}
        rows={4}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={[error ? `${id}-error` : "", `${id}-help`].filter(Boolean).join(" ")}
      />
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      <FieldHint id={`${id}-help`}>{help}{reasonMaxLength}文字以内（{countCharacters(value)}文字）</FieldHint>
    </Field>
  );
}
