import { Field, FieldError, FieldHint, FieldLabel } from "@/components/ui";
import { PasswordInputRow } from "./PasswordInputRow";

/** 必須のパスワードの項目：ラベル・表示の切り替え付きの欄・条件の説明・エラー（docs/DESIGN.md §9.24・§9.25）。 */
export function PasswordField({ id, name, label, hint, autoComplete, value, error, disabled, onChange }: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  autoComplete: string;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const describedBy = [hint && `${id}-help`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <Field>
      <FieldLabel htmlFor={id} required>{label}</FieldLabel>
      <PasswordInputRow id={id} name={name} label={label} autoComplete={autoComplete} value={value} aria-invalid={Boolean(error)}
        aria-describedby={describedBy} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      {hint ? <FieldHint id={`${id}-help`}>{hint}</FieldHint> : null}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </Field>
  );
}
