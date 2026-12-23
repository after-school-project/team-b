"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { ProfileHidingAvailability } from "@/admin/users";
import {
  closeDialog, DialogActions, DialogForm, DialogSubject, DialogText, DialogTitle, ModalDialog,
} from "@/components/dialog/ModalDialog";
import { Button } from "@/components/ui";
import manageStyles from "../../manage.module.css";
import { OutcomeAlert, type OutcomeAlertMessage } from "../../outcome-alert";
import { ReasonField, reasonError } from "../../reason-field";
import styles from "../../review.module.css";
import { outcomeMessage } from "../../submit-outcome";
import { useSubmission } from "../../use-submission";
import { SetupLinkReissue } from "./setup-link-reissue";

const unavailableMessages: Record<Exclude<ProfileHidingAvailability, "available">, string> = {
  already_hidden: "このプロフィールは非表示です。公開に戻すには、本人の修正による再公開申請を審査します。",
  school_only: "アプリ管理者のプロフィールは、学校管理者だけが非表示にできます。",
  not_applicable: "学校管理者のプロフィールは、非表示の対象外です。",
};

/** 1つの操作。ダイアログの文言・送信先・送る値と、必須の理由の欄。 */
type Operation = {
  /** 開くボタンとダイアログの見出し（「アカウントを停止する」）。 */
  label: string;
  confirmLabel: string;
  /** 確定したときの案内。 */
  done: string;
  /** 送信の失敗の案内に入れる操作の名前。 */
  action: string;
  danger: boolean;
  description?: string;
  path: "suspension" | "app-manager-role" | "profile-hiding";
  /** 確定したときに API が返す状態。 */
  state: "suspended" | "active" | "assigned" | "revoked" | "hidden";
  input: Record<string, unknown>;
  reasons: readonly { name: string; label: string; help: string }[];
};

/**
 * 操作のボタンと、理由の入力欄を含む確認ダイアログ（docs/DESIGN.md §9.16）。理由が空のままではダイアログを閉じずに
 * 最初の誤りの欄へフォーカスを移す。競合・失敗もダイアログの中で案内し、入力した理由を保つ。
 */
function OperationDialog({ userId, name, version, operation, disabled, onOpen, onDone }: {
  userId: string;
  name: string;
  version: number;
  operation: Operation;
  disabled: boolean;
  onOpen: () => void;
  onDone: (message: string) => void;
}) {
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [alert, setAlert] = useState<OutcomeAlertMessage | null>(null);
  const { sending, submit } = useSubmission(
    `/api/v1/admin/users/${encodeURIComponent(userId)}/${operation.path}`, [operation.state],
  );
  const { reasons, description } = operation;

  // 確定せずに閉じたときは、開き直して続けられるよう入力した理由を残す。
  function onClose() {
    setErrors({});
    setAlert(null);
    setOpen(false);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const found = Object.fromEntries(reasons.map((reason) => [reason.name, reasonError(values[reason.name] ?? "", reason.label)]));
    // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
    flushSync(() => {
      setErrors(found);
      setAlert(null);
    });
    const invalid = reasons.find((reason) => found[reason.name]);
    if (invalid) {
      document.getElementById(`${id}-${invalid.name}`)?.focus();
      return;
    }
    const outcome = await submit({ expectedVersion: version, ...operation.input, ...values });
    if (!outcome) return;
    if (outcome.kind === "done") {
      setValues({});
      closeDialog(form);
      onDone(operation.done);
      return;
    }
    setAlert(outcomeMessage(outcome.kind, operation.action));
  }

  return (
    <>
      <Button ref={opener} type="button" variant={operation.danger ? "dangerQuiet" : "secondary"} aria-haspopup="dialog"
        disabled={disabled} onClick={() => {
          onOpen();
          setOpen(true);
        }}>{operation.label}</Button>
      {/* 低い画面でも、開いた直後に操作の名前と対象が見えるよう、最初のフォーカスは見出しに置く。 */}
      <ModalDialog open={open} onClose={onClose} returnFocus={() => opener.current?.focus()} initialFocus={title} busy={sending}
        labelledBy={`${id}-title`} describedBy={description ? `${id}-description` : undefined}>
        <DialogForm onSubmit={onSubmit} noValidate aria-busy={sending}>
          <DialogTitle ref={title} id={`${id}-title`} tabIndex={-1}>{operation.label}</DialogTitle>
          <DialogSubject>対象：{name}</DialogSubject>
          {description ? <DialogText id={`${id}-description`}>{description}</DialogText> : null}
          {reasons.map((reason) => (
            <ReasonField key={reason.name} id={`${id}-${reason.name}`} label={reason.label} required="必須" help={reason.help}
              value={values[reason.name] ?? ""} error={errors[reason.name] ?? null} disabled={sending} onChange={(value) => {
                setValues((current) => ({ ...current, [reason.name]: value }));
                setErrors((current) => ({ ...current, [reason.name]: null }));
              }} />
          ))}
          <OutcomeAlert alert={alert} />
          <DialogActions>
            <Button type="button" variant="secondary" disabled={sending}
              onClick={(event) => closeDialog(event.currentTarget)}>キャンセル</Button>
            <Button type="submit" variant={operation.danger ? "danger" : "primary"} disabled={sending}>
              {sending ? "送信中…" : operation.confirmLabel}
            </Button>
          </DialogActions>
        </DialogForm>
      </ModalDialog>
    </>
  );
}

function OperationSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={manageStyles.opSection}>
      <h3 className={manageStyles.opTitle}>{title}</h3>
      {children}
    </div>
  );
}

/** 右の「利用者の管理」の操作（AD-11。docs/DESIGN.md §9.16）。できる操作だけを出し、確定した後は画面を読み直す。 */
export function UserOperations({ userId, name, version, suspension, appManager, canChangeAppManager, hiding, sourceCaseId, username, canResetPassword }: {
  userId: string;
  /** ダイアログに示す対象の名前。 */
  name: string;
  /** 表示した利用者の版番号。 */
  version: number;
  /** 停止（suspend）・停止の解除（resume）のうち、できる操作。 */
  suspension: "suspend" | "resume" | null;
  /** アプリ管理者権限があるか。 */
  appManager: boolean;
  canChangeAppManager: boolean;
  hiding: ProfileHidingAvailability;
  sourceCaseId?: string;
  /** 対象のログインID。学校管理者が見ているときだけ渡される。 */
  username?: string | null;
  canResetPassword: boolean;
}) {
  const router = useRouter();
  const feedback = useRef<HTMLParagraphElement>(null);
  const [done, setDone] = useState<{ message: string; version: number } | null>(null);

  useEffect(() => {
    if (done) feedback.current?.focus();
  }, [done]);

  const shared = {
    userId, name, version,
    // 確定した後、最新の版を受け取るまでは、古い版番号での操作を受け付けない。
    disabled: done?.version === version,
    onOpen: () => setDone(null),
    onDone: (message: string) => {
      setDone({ message, version });
      router.refresh();
    },
  };
  const suspend = suspension === "suspend";
  const suspensionAction = suspend ? "アカウントを停止" : "アカウントの停止を解除";
  const roleAction = appManager ? "アプリ管理者権限を解除" : "アプリ管理者権限を付与";

  return (
    <>
      {done ? <p ref={feedback} className={styles.success} role="status" tabIndex={-1}>{done.message}</p> : null}
      <div className={manageStyles.opSections}>
        {suspension ? (
          <OperationSection title="停止・解除">
            <OperationDialog key={suspension} {...shared} operation={{
              label: `${suspensionAction}する`, confirmLabel: `${suspensionAction}する`, done: `${suspensionAction}しました。`,
              action: suspensionAction, danger: suspend,
              description: suspend ? "本人は停止の案内とログアウトだけを利用できます。担当中の通報案件があれば、引継ぎ待ちになります。" : undefined,
              path: "suspension", state: suspend ? "suspended" : "active", input: { suspended: suspend, sourceCaseId },
              reasons: [
                { name: "publicReason", label: "本人向け理由", help: "本人向けの記録に保存します。" },
                { name: "internalReason", label: "内部理由", help: "停止・解除の権限がある管理者向けの記録に保存します。" },
              ],
            }} />
          </OperationSection>
        ) : null}
        {canChangeAppManager ? (
          <OperationSection title="アプリ管理者権限">
            <p className={manageStyles.opText}>{appManager ? "付与されています。" : "付与されていません。"}</p>
            <OperationDialog key={appManager ? "revoke" : "assign"} {...shared} operation={{
              label: `${roleAction}する`, confirmLabel: `${roleAction}する`, done: `${roleAction}しました。`,
              action: roleAction, danger: appManager,
              description: appManager ? "本人は管理機能を利用できなくなります。担当中の通報案件があれば、引継ぎ待ちになります。" : undefined,
              path: "app-manager-role", state: appManager ? "revoked" : "assigned", input: { assigned: !appManager }, reasons: [],
            }} />
          </OperationSection>
        ) : null}
        {username ? (
          <OperationSection title="パスワードの設定用リンク">
            {canResetPassword ? (
              <>
                <p className={manageStyles.opText}>本人がパスワードを忘れたときや、リンクの期限が切れたときに使います。</p>
                <SetupLinkReissue {...shared} username={username} />
              </>
            ) : <p className={styles.blocked}>学校管理者の再発行は、開発担当に依頼してください。</p>}
          </OperationSection>
        ) : null}
        <OperationSection title="プロフィールの非表示">
          {hiding === "available" ? (
            <>
              <p className={manageStyles.opText}>
                非表示にすると、ほかの利用者にプロフィールが表示されなくなり、本人は新しい投稿や既存の投稿の編集ができなくなります。
                {appManager ? "アプリ管理者としての機能も使えなくなり、担当中の通報案件は引継ぎ待ちになります。" : ""}
              </p>
              <OperationDialog {...shared} operation={{
                label: "プロフィールを非表示にする", confirmLabel: "非表示にする", done: "プロフィールを非表示にしました。",
                action: "プロフィールの非表示", danger: true,
                description: "入力した理由が本人に通知されます。公開に戻すには、本人の修正と再公開の審査が必要です。",
                path: "profile-hiding", state: "hidden", input: { sourceCaseId },
                reasons: [{ name: "reason", label: "非表示の理由", help: "本人に通知されます。" }],
              }} />
            </>
          ) : <p className={styles.blocked}>{unavailableMessages[hiding]}</p>}
          {hiding === "already_hidden" ? (
            <p className={styles.sideLink}><Link href="/admin/profile-reviews">プロフィール再公開審査へ</Link></p>
          ) : null}
        </OperationSection>
      </div>
    </>
  );
}
