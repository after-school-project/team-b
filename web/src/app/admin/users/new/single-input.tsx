"use client";

import type { ReactNode } from "react";
import {
  accountFieldLabels, type AccountFormErrors, type AccountFormValues, type BaseRole, type YearRanges,
} from "@/admin/account-form";
import { departments, type YearRange } from "@/admin/account-options";
import { useEarlyInput, useStarted } from "@/components/account/use-early-input";
import { Button, Field, FieldError, FieldHint, FieldLabel, FieldLegend, fieldClassName, Select, TextInput } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { baseRoleLabels } from "../../labels";
import manageStyles from "../../manage.module.css";
import styles from "./account-issue.module.css";
import { ErrorNotice, StepTitle } from "./parts";

type TextField = "username" | "displayName" | "privateRealName" | "schoolReference";
type SelectField = "department" | "entryYear" | "graduationYear";

/** 画面が動き始める前に入力できる欄。卒業予定は、所属を取り込むまで選べないため含めない。 */
const earlyFields = [
  "username", "displayName", "baseRole", "privateRealName", "schoolReference", "department", "entryYear", "graduationYear",
] as const;

const idOf = (field: string) => `account-${field}`;

/** 新しい年度から順に並べる。 */
function yearOptions({ min, max }: YearRange) {
  return Array.from({ length: max - min + 1 }, (_, index) => {
    const year = String(max - index);
    return { value: year, label: `${year}年度` };
  });
}

/** 「1人ずつ」の入力（AD-12）。 */
export function SingleInput({ values, errors, years, onChange, onSubmit }: {
  values: AccountFormValues;
  errors: AccountFormErrors;
  years: YearRanges;
  onChange: (change: Partial<AccountFormValues>) => void;
  onSubmit: () => void;
}) {
  const form = useEarlyInput(earlyFields, (name, value) => onChange({ [name]: value }));
  const started = useStarted();
  const errorCount = Object.keys(errors).length;

  function describedBy(field: keyof AccountFormErrors, hint: boolean) {
    return [errors[field] && `${idOf(field)}-error`, hint && `${idOf(field)}-help`].filter(Boolean).join(" ") || undefined;
  }
  function errorOf(field: keyof AccountFormErrors): ReactNode {
    return errors[field] ? <FieldError id={`${idOf(field)}-error`}>{errors[field]}</FieldError> : null;
  }

  function text(field: TextField, hint: string) {
    return (
      <Field>
        <FieldLabel htmlFor={idOf(field)} required>{accountFieldLabels[field]}</FieldLabel>
        <FieldHint id={`${idOf(field)}-help`}>{hint}</FieldHint>
        {errorOf(field)}
        <TextInput id={idOf(field)} name={field} type="text" autoComplete="off" value={values[field]}
          {...(field === "username" ? { autoCapitalize: "none", spellCheck: false } : {})}
          aria-invalid={errors[field] ? true : undefined} aria-describedby={describedBy(field, true)}
          onChange={(event) => onChange({ [field]: event.target.value })} />
      </Field>
    );
  }

  function select(field: SelectField, options: readonly { value: string; label: string }[]) {
    return (
      <Field>
        <FieldLabel htmlFor={idOf(field)} optional>{accountFieldLabels[field]}</FieldLabel>
        {errorOf(field)}
        <Select id={idOf(field)} name={field} value={values[field]} aria-invalid={errors[field] ? true : undefined}
          aria-describedby={describedBy(field, false)} onChange={(event) => onChange({ [field]: event.target.value })}>
          <option value="">未設定</option>
          {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </Field>
    );
  }

  return (
    // method="post": JavaScript が動く前に送信されても、実名などを URL に含めない。
    // autoComplete="off": ブラウザーの「戻る」で、前に入力した人の所属・学科・年度だけが復元され、次の人に引き継がれるのを防ぐ。
    <form ref={form} className={styles.section} method="post" autoComplete="off" noValidate aria-label="アカウントの入力" onSubmit={(event) => {
      event.preventDefault();
      onSubmit();
    }}>
      <StepTitle step={1}>入力</StepTitle>
      {errorCount > 0 ? <ErrorNotice title={`${errorCount}か所の入力を確認してください。`} /> : null}
      <div className={styles.panel}>
        <div className={styles.group}>
          <h3>アカウント</h3>
          {text("username", "小文字の英数字と_（アンダースコア）で3〜30文字。")}
          {text("displayName", "ほかの利用者に表示されます。1〜50文字。")}
          {/* 矢印キーで選べるよう、見た目は四角のチェックでも中身はラジオボタンにする（docs/DESIGN.md §9.23）。 */}
          <fieldset className={cx(fieldClassName(), styles.roles)} aria-describedby={describedBy("baseRole", true)}>
            <FieldLegend required>{accountFieldLabels.baseRole}</FieldLegend>
            <FieldHint id={`${idOf("baseRole")}-help`}>1つ選んでください。</FieldHint>
            {errorOf("baseRole")}
            <div className={styles.roleOptions}>
              {(Object.keys(baseRoleLabels) as BaseRole[]).map((role) => (
                <label key={role} className={manageStyles.check}>
                  <input className={styles.checkMark} type="radio" name="baseRole" value={role} checked={values.baseRole === role}
                    onChange={() => onChange({ baseRole: role, ...(role !== "student" && { isGraduating: false }) })} />
                  {baseRoleLabels[role]}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label className={manageStyles.check}>
              <input type="checkbox" checked={values.isGraduating} disabled={values.baseRole !== "student"}
                aria-describedby={describedBy("isGraduating", true)}
                onChange={(event) => onChange({ isGraduating: event.target.checked })} />
              卒業予定として登録する
            </label>
            <FieldHint id={`${idOf("isGraduating")}-help`}>在校生を選んだときだけ使えます。</FieldHint>
            {errorOf("isGraduating")}
          </div>
        </div>
        <div className={styles.group}>
          <div>
            <h3>本人確認情報</h3>
            <FieldHint>学校管理者だけが閲覧できます。</FieldHint>
          </div>
          {text("privateRealName", "1〜100文字。")}
          {text("schoolReference", "学籍番号など、学校の名簿と照らし合わせられる情報。1〜100文字。")}
        </div>
        <div className={styles.group}>
          <h3>学科・年度</h3>
          {select("department", departments.map((name) => ({ value: name, label: name })))}
          <div className={styles.twoColumns}>
            {select("entryYear", yearOptions(years.entryYear))}
            {select("graduationYear", yearOptions(years.graduationYear))}
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        {/* 動き始める前に送信すると、実名などがサーバーへ送られ、入力も消える。無効な間は、入力欄の Enter でも送信されない。 */}
        <Button type="submit" wide disabled={!started} className={styles.fullOnNarrow}>確認へ進む</Button>
      </div>
    </form>
  );
}
