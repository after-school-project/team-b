import type { ReactNode } from "react";
import type { BaseRole } from "@/admin/account-form";
import { StatusBadge } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { baseRoleLabels } from "../../labels";
import styles from "./account-issue.module.css";

/** 段階の見出しと、エラーの案内のID。段階が変わったとき・誤りがあるときのフォーカス先。 */
export const stepTitleId = "account-issue-step";
export const stepErrorId = "account-issue-error";

/** 「入力 1 / 3」の見出し。 */
export function StepTitle({ step, children }: { step: 1 | 2 | 3; children: ReactNode }) {
  return (
    <div className={styles.step}>
      <h2 id={stepTitleId} tabIndex={-1}>{children}</h2>
      <span className={styles.stepCount}>{step} / 3</span>
    </div>
  );
}

/** エラーの案内。出したときに `stepErrorId` へフォーカスを移す。 */
export function ErrorNotice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div id={stepErrorId} className={cx(styles.notice, styles.error)} role="alert" tabIndex={-1}>
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function WarningNotice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={cx(styles.notice, styles.warning)}>
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function SuccessNotice({ id, children }: { id?: string; children: ReactNode }) {
  return <p id={id} className={cx(styles.notice, styles.success)} role="status" tabIndex={id ? -1 : undefined}>{children}</p>;
}

/** 行・列・理由などの表。1列目を行の見出しにする。 */
export function DataTable({ label, heads, rows, className }: {
  label: string;
  /** 見出しと幅（%）。 */
  heads: readonly (readonly [string, number])[];
  rows: readonly { key: string; cells: readonly ReactNode[] }[];
  className?: string;
}) {
  return (
    <table className={cx(styles.table, className)} aria-label={label}>
      <thead>
        <tr>{heads.map(([head, width]) => <th key={head} scope="col" style={{ width: `${width}%` }}>{head}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(({ key, cells: [first, ...rest] }) => (
          <tr key={key}>
            <th scope="row">{first}</th>
            {rest.map((cell, index) => <td key={index}>{cell}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const roleTones = { student: "info", alumni: "success", staff: "neutral" } as const;

export function RoleBadges({ baseRole, isGraduating = false }: { baseRole: BaseRole; isGraduating?: boolean }) {
  return (
    <span className={styles.badges}>
      <StatusBadge tone={roleTones[baseRole]}>{baseRoleLabels[baseRole]}</StatusBadge>
      {isGraduating ? <StatusBadge tone="warning">卒業予定</StatusBadge> : null}
    </span>
  );
}
