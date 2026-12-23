"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CsvAccount, DuplicateReference } from "@/admin/account-csv";
import { accountFieldLabels, type AccountEntry } from "@/admin/account-form";
import { Button, FieldError, FieldHint, StatusBadge } from "@/components/ui";
import { baseRoleLabels } from "../../labels";
import manageStyles from "../../manage.module.css";
import { OutcomeAlert, type OutcomeAlertMessage } from "../../outcome-alert";
import styles from "./account-issue.module.css";
import { duplicateTitle } from "./bulk-input";
import { DataTable, RoleBadges, StepTitle, WarningNotice } from "./parts";

const none = "―";

function yearLines({ entryYear, graduationYear }: AccountEntry) {
  const lines = [entryYear && `${entryYear}年度入学`, graduationYear && `${graduationYear}年度卒業`].filter(Boolean);
  return lines.length > 0 ? lines.map((line) => <span key={line} className={styles.line}>{line}</span>) : none;
}

function SingleSummary({ entry }: { entry: AccountEntry }) {
  const year = (value: number | null) => value ? `${value}年度` : "未設定";
  const items: [keyof AccountEntry, string][] = [
    ["username", entry.username], ["displayName", entry.displayName],
    ["baseRole", baseRoleLabels[entry.baseRole] + (entry.isGraduating ? "（卒業予定）" : "")],
    ["privateRealName", entry.privateRealName], ["schoolReference", entry.schoolReference],
    ["department", entry.department ?? "未設定"], ["entryYear", year(entry.entryYear)], ["graduationYear", year(entry.graduationYear)],
  ];
  return (
    <div className={styles.panel}>
      <dl className={styles.facts}>
        {items.map(([field, value]) => <div key={field}><dt>{accountFieldLabels[field]}</dt><dd>{value}</dd></div>)}
      </dl>
    </div>
  );
}

function BulkSummary({ accounts, duplicates }: { accounts: readonly CsvAccount[]; duplicates: readonly DuplicateReference[] }) {
  const duplicated = new Set(duplicates.map(({ reference }) => reference));
  const reference = ({ schoolReference }: AccountEntry) => (
    <>{schoolReference}{duplicated.has(schoolReference) ? <>{" "}<StatusBadge tone="warning">重複</StatusBadge></> : null}</>
  );
  return (
    <>
      <div className={styles.wide}>
        <DataTable label="発行する人" heads={[
          ["行", 6], ["ログインID", 16], ["表示名", 14], ["所属", 11], ["実名", 12], ["照会情報", 12], ["学科", 16], ["入学・卒業", 13],
        ]} rows={accounts.map(({ row, entry }) => ({
          key: entry.username,
          cells: [row, <span key="id" className={styles.loginId}>{entry.username}</span>, entry.displayName,
            <RoleBadges key="role" baseRole={entry.baseRole} isGraduating={entry.isGraduating} />, entry.privateRealName,
            reference(entry), entry.department ?? none, yearLines(entry)],
        }))} />
      </div>
      <ul className={styles.cards} aria-label="発行する人">
        {accounts.map(({ row, entry }) => (
          <li key={entry.username} className={styles.card}>
            <div className={styles.badges}>
              <span className={styles.small}>{row}行目</span>
              <RoleBadges baseRole={entry.baseRole} isGraduating={entry.isGraduating} />
            </div>
            <h3>{entry.displayName}</h3>
            <dl className={styles.cardFacts}>
              <div><dt>ログインID</dt><dd className={styles.loginId}>{entry.username}</dd></div>
              <div><dt>実名</dt><dd>{entry.privateRealName}</dd></div>
              <div><dt>照会情報</dt><dd>{reference(entry)}</dd></div>
              <div><dt>学科</dt><dd>{entry.department ?? none}</dd></div>
              <div><dt>入学・卒業</dt><dd>{yearLines(entry)}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

/** 確認（AD-12）。発行する内容の全件を示し、学校で利用資格を確認済みであることのチェックを必須にする。 */
export function Confirm({ accounts, duplicates, bulk, sending, alert, onIssue, onBack }: {
  accounts: readonly CsvAccount[];
  duplicates: readonly DuplicateReference[];
  bulk: boolean;
  sending: boolean;
  alert: OutcomeAlertMessage | null;
  onIssue: () => void;
  onBack: () => void;
}) {
  const checkbox = useRef<HTMLInputElement>(null);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState(false);
  const count = accounts.length;

  function issue() {
    if (sending) return;
    if (!verified) {
      flushSync(() => setError(true));
      checkbox.current?.focus();
      return;
    }
    onIssue();
  }

  return (
    <section className={bulk ? styles.fullSection : styles.section} aria-label="発行する内容の確認">
      <StepTitle step={2}>確認</StepTitle>
      <p className={styles.lead}>
        {bulk ? `${count}人の内容を確認してください。1人でも発行できない人がいるときは、誰も発行しません。` : "次の内容でアカウントを発行します。"}
      </p>
      {duplicates.length > 0 ? <WarningNotice title={duplicateTitle(duplicates)} /> : null}
      {bulk ? <BulkSummary accounts={accounts} duplicates={duplicates} /> : <SingleSummary entry={accounts[0].entry} />}
      <div className={styles.verify}>
        <OutcomeAlert alert={alert} />
        <div>
          {error ? <FieldError id="account-verified-error">学校で利用資格を確認してから、チェックを入れてください。</FieldError> : null}
          <label className={manageStyles.check}>
            <input ref={checkbox} type="checkbox" checked={verified} disabled={sending} aria-required="true"
              aria-invalid={error || undefined}
              aria-describedby={`${error ? "account-verified-error " : ""}account-verified-help`} onChange={(event) => {
                setVerified(event.target.checked);
                setError(false);
              }} />
            学校で利用資格を確認済みです
          </label>
          <FieldHint id="account-verified-help">
            発行すると、本人がパスワードを決めるための「設定用リンク」を一度だけ表示します。
          </FieldHint>
        </div>
        <div className={styles.actions}>
          {/* 押したボタンのフォーカスを保つため、送信中も disabled にしない。 */}
          <Button type="button" wide className={styles.fullOnNarrow} aria-disabled={sending || undefined} onClick={issue}>
            {sending ? "発行中…" : `${count}人のアカウントを発行する`}
          </Button>
          {sending ? null : (
            <Button type="button" variant="secondary" className={styles.fullOnNarrow} onClick={onBack}>入力へ戻る</Button>
          )}
        </div>
        {sending ? (
          <FieldHint role="status">
            {count > 1 ? "人数が多いと、数秒以上かかることがあります。" : ""}終わるまで、この画面を閉じないでください。
          </FieldHint>
        ) : null}
      </div>
    </section>
  );
}
