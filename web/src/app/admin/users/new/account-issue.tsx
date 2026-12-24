"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { flushSync } from "react-dom";
import { readAccounts, type CsvAccount, type CsvError } from "@/admin/account-csv";
import {
  accountFieldLabels, emptyAccountForm, readAccountForm,
  type AccountField, type AccountFormErrors, type AccountFormValues, type YearRanges,
} from "@/admin/account-form";
import { useKeyedRequest } from "@/app/use-keyed-request";
import { ConfirmDialog } from "@/components/dialog/ConfirmDialog";
import { Button } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import manageStyles from "../../manage.module.css";
import { OutcomeAlert, type OutcomeAlertMessage } from "../../outcome-alert";
import { outcomeMessage } from "../../submit-outcome";
import { accountFieldPath, setupLinkOutcome, type FieldProblem, type SetupLinkOutcome } from "../setup-link-outcome";
import { useLeaveGuard } from "../use-leave-guard";
import styles from "./account-issue.module.css";
import { BulkInput, type ReissueInput, type SelectedCsv } from "./bulk-input";
import { Confirm } from "./confirm";
import { useCsvReader, type CsvFile } from "./csv-picker";
import { ErrorNotice, stepErrorId, StepTitle, stepTitleId } from "./parts";
import { Result, type IssueResult, type SaveState } from "./result";
import { SingleInput } from "./single-input";

type Mode = "single" | "bulk";

/** 送った要求。結果を受け取れなかったときに、同じ内容・同じ再送キーで送り直す。 */
type SentRequest =
  | { operation: "issue"; accounts: readonly CsvAccount[] }
  | { operation: "reissue"; input: ReissueInput };

type Step =
  | { name: "input" }
  | { name: "confirm"; accounts: readonly CsvAccount[] }
  /** 応答を受け取れず、確定したか分からない。 */
  | { name: "unknown"; request: SentRequest }
  /** 確定済みと分かったが、設定用リンクは二度と受け取れない。`reissue` で発行し直す。 */
  | { name: "issued"; operation: SentRequest["operation"]; count: number; reissue: ReissueInput }
  | { name: "result"; result: IssueResult; save: SaveState };

const usersHref = "/admin/users";

function usernamesOf(request: SentRequest): string[] {
  return request.operation === "issue" ? request.accounts.map(({ entry }) => entry.username) : request.input.usernames;
}

/** サーバーが返した誤りの場所を、CSVの行と列に直す。 */
function csvErrors(accounts: readonly CsvAccount[], problems: readonly FieldProblem[], message: (account: CsvAccount, problem: FieldProblem) => string): CsvError[] {
  return problems.flatMap((problem) => {
    const place = accountFieldPath(problem.path);
    const account = place && accounts[place.index];
    if (!place || !account || !Object.hasOwn(accountFieldLabels, place.field)) return [];
    return [{ row: account.row, column: accountFieldLabels[place.field as AccountField], message: message(account, problem) }];
  });
}

/**
 * アカウントの発行（AD-12。docs/DESIGN.md §9.23）。入力 → 確認 → 結果を同じ画面で進める。
 * 設定用リンクは最初の応答だけで届くため、応答を受け取れなかったときは、同じ操作の再送で確定したかを確かめてから発行し直す。
 */
export function AccountIssue({ years }: { years: YearRanges }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("single");
  const [step, setStep] = useState<Step>({ name: "input" });
  const [form, setForm] = useState<AccountFormValues>(emptyAccountForm);
  const [formErrors, setFormErrors] = useState<AccountFormErrors>({});
  const [csv, setCsv] = useState<SelectedCsv | null>(null);
  /** 確定しなかった送信の案内。 */
  const [alert, setAlert] = useState<OutcomeAlertMessage | null>(null);
  /** 発行し直しの確認ダイアログの対象。 */
  const [asking, setAsking] = useState<ReissueInput | null>(null);
  /** 設定用リンクを保存せずに離れる確認ダイアログの、続きの操作。 */
  const [leaving, setLeaving] = useState<{ proceed: () => void } | null>(null);
  const issueRequest = useKeyedRequest<SetupLinkOutcome>("/api/v1/admin/accounts", setupLinkOutcome);
  const reissueRequest = useKeyedRequest<SetupLinkOutcome>("/api/v1/admin/accounts/password-resets", setupLinkOutcome);
  const sending = issueRequest.sending || reissueRequest.sending;
  const unsaved = step.name === "result" && step.result.links.length > 0 && step.save !== "saved";

  /** 画面を切り替え、変わったことが伝わるよう、新しい見出しかエラーへフォーカスを移す。 */
  function show(update: () => void, focus: typeof stepTitleId | typeof stepErrorId = stepTitleId) {
    flushSync(update);
    document.getElementById(focus)?.focus();
  }

  useLeaveGuard({ active: sending || unsaved, unloadOnly: step.name === "unknown", backHref: usersHref }, ({ href }) => {
    // 送信中は、結果を受け取れなくなるため移動させない。
    if (!sending) setLeaving({ proceed: () => router.push(href) });
  });

  /** 設定用リンクを保存していなければ、確認してから進む。 */
  function leaveTo(proceed: () => void) {
    if (sending) return;
    if (unsaved) setLeaving({ proceed });
    else proceed();
  }

  function restart(next: Mode, keepInput: boolean) {
    show(() => {
      setMode(next);
      setStep({ name: "input" });
      setAlert(null);
      setFormErrors({});
      if (!keepInput) clearInput();
    });
  }

  function toInput(update: () => void, focus: typeof stepTitleId | typeof stepErrorId = stepTitleId) {
    show(() => {
      setStep({ name: "input" });
      setAlert(null);
      update();
    }, focus);
  }

  function checkForm() {
    const read = readAccountForm(form);
    if ("errors" in read) {
      show(() => setFormErrors(read.errors), stepErrorId);
      return;
    }
    show(() => {
      setFormErrors({});
      // 1人ずつの確認では行番号を使わない。
      setStep({ name: "confirm", accounts: [{ row: 1, entry: read.entry }] });
    });
  }

  function pickCsv(file: CsvFile) {
    if ("reading" in file) {
      setCsv({ name: file.name, result: { kind: "reading" } });
      return;
    }
    const result = "error" in file ? { kind: "unreadable" as const, message: file.error } : readAccounts(file.text, years);
    const selected = { name: file.name, result };
    // ほかの画面を開いている間に読み終えたら、フォーカスを動かさない。
    if (result.kind === "accounts" || mode !== "bulk" || step.name !== "input") setCsv(selected);
    else show(() => setCsv(selected), stepErrorId);
  }

  const csvReader = useCsvReader(pickCsv);

  function clearInput() {
    setForm(emptyAccountForm);
    setCsv(null);
    csvReader.cancel();
  }

  /** 発行が拒否された理由を、入力の画面に示す。1人でも発行できない人がいれば、誰も発行していない。 */
  function showRefused(accounts: readonly CsvAccount[], kind: "taken" | "rejected", problems: readonly FieldProblem[]) {
    if (mode === "single") {
      const errors: AccountFormErrors = {};
      for (const problem of problems) {
        const field = accountFieldPath(problem.path)?.field;
        if (field && Object.hasOwn(accountFieldLabels, field)) {
          errors[field as AccountField] = kind === "taken" ? "このログインIDは発行済みです。別のログインIDを入力してください。" : problem.message;
        }
      }
      if (Object.keys(errors).length === 0) {
        setAlert(outcomeMessage("invalid", "発行"));
        return;
      }
      toInput(() => setFormErrors(errors), stepErrorId);
      return;
    }
    const errors = csvErrors(accounts, problems, ({ entry }, { message }) =>
      kind === "taken" ? `「${entry.username}」は発行済みです。` : message);
    toInput(() => setCsv((current) => current && {
      ...current,
      refused: kind === "taken" ? {
        title: `発行済みのログインIDが${errors.length}件あるため、誰も発行していません。`,
        help: "ログインIDを変えるか、発行済みの行を消して、CSVを選び直してください。", errors,
      } : {
        title: "入力に誤りがあるため、誰も発行していません。", help: "表計算ソフトで直して保存し、CSVを選び直してください。", errors,
      },
    }), stepErrorId);
  }

  function settle(request: SentRequest, outcome: SetupLinkOutcome) {
    const reissued = request.operation === "reissue";
    switch (outcome.kind) {
      case "issued":
        show(() => {
          const { links, expiresAt, skipped } = outcome;
          setStep({ name: "result", result: { reissued, links, expiresAt, skipped }, save: "none" });
          setAlert(null);
          clearInput();
        });
        return;
      case "replayed":
        show(() => {
          setAlert(null);
          setStep({
            name: "issued", operation: request.operation, count: outcome.count,
            reissue: {
              // 1人も発行し直していなければ、前回と同じ一括処理IDで、変えなかった理由を確かめられる。
              batchId: request.operation === "reissue" && outcome.count === 0 ? request.input.batchId : outcome.resourceId,
              usernames: usernamesOf(request),
            },
          });
        });
        return;
      case "unconfirmed":
        show(() => {
          setAlert(null);
          setStep({ name: "unknown", request });
        }, stepErrorId);
        return;
      case "taken":
      case "rejected":
        if (request.operation === "issue") showRefused(request.accounts, outcome.kind, outcome.fields);
        else setAlert(outcomeMessage("invalid", "発行し直し"));
        return;
      default:
        // 結果を確かめる前に読み込み直すと、同じ操作として確認できなくなる。
        setAlert(step.name === "unknown" ? {
          message: outcome.kind === "unauthenticated"
            ? "ログイン状態を確認できませんでした。別のタブでログインし直してから、もう一度「結果を確認する」を押してください。"
            : "結果を確認できませんでした。時間をおいて、もう一度「結果を確認する」を押してください。",
          reload: false,
        } : outcomeMessage(outcome.kind, reissued ? "設定用リンクの発行し直し" : "アカウントの発行"));
    }
  }

  async function send(request: SentRequest) {
    setAlert(null);
    const outcome = request.operation === "issue"
      ? await issueRequest.submit({ accounts: request.accounts.map(({ entry }) => entry), schoolVerified: true, confirmed: true })
      : await reissueRequest.submit({ ...request.input, confirmed: true });
    if (outcome) settle(request, outcome);
  }

  function content() {
    switch (step.name) {
      case "input":
        return mode === "single" ? (
          <SingleInput values={form} errors={formErrors} years={years} onSubmit={checkForm} onChange={(change) => {
            setForm((current) => ({ ...current, ...change }));
            setFormErrors((current) => {
              const next = { ...current };
              for (const field of Object.keys(change) as AccountField[]) delete next[field];
              return next;
            });
          }} />
        ) : (
          <BulkInput csv={csv} alert={alert} reissuing={reissueRequest.sending} onSelect={(file) => void csvReader.read(file)} onReissue={setAsking}
            onConfirm={() => {
              if (csv?.result.kind !== "accounts") return;
              const { accounts } = csv.result;
              show(() => {
                setAlert(null);
                setStep({ name: "confirm", accounts });
              });
            }} />
        );
      case "confirm":
        return (
          <Confirm accounts={step.accounts} bulk={mode === "bulk"} sending={issueRequest.sending} alert={alert}
            duplicates={mode === "bulk" && csv?.result.kind === "accounts" ? csv.result.duplicateReferences : []}
            onIssue={() => void send({ operation: "issue", accounts: step.accounts })} onBack={() => toInput(() => {})} />
        );
      case "unknown":
        return (
          <section className={styles.section} aria-label="結果">
            <StepTitle step={3}>結果</StepTitle>
            <ErrorNotice title={step.request.operation === "issue" ? "発行できたか確認できませんでした。" : "発行し直せたか確認できませんでした。"}>
              <p>
                {step.request.operation === "issue"
                  ? "通信が途中で切れました。もう一度発行せずに、まず結果を確認してください。"
                  : "通信が途中で切れました。まず結果を確認してください。"}
              </p>
            </ErrorNotice>
            <OutcomeAlert alert={alert} />
            <div className={styles.actions}>
              <Button type="button" wide className={styles.fullOnNarrow} aria-disabled={sending || undefined}
                onClick={() => void send(step.request)}>{sending ? "確認中…" : "結果を確認する"}</Button>
            </div>
          </section>
        );
      case "issued":
        return (
          <section className={styles.section} aria-label="結果">
            <StepTitle step={3}>結果</StepTitle>
            <div className={cx(styles.notice, styles.warning)} role="status">
              <strong>
                {step.operation === "issue" ? `${step.count}人のアカウントは発行済みです。設定用リンクは表示できません。`
                  : step.count > 0 ? `${step.count}人の設定用リンクは発行し直し済みです。設定用リンクは表示できません。`
                    : "設定用リンクを発行し直した人はいません。"}
              </strong>
              <span>
                {step.count > 0 ? "発行し直すと、新しい設定用リンクを一度だけ表示します。" : "もう一度発行し直すと、変えなかった理由を確認できます。"}
              </span>
            </div>
            <OutcomeAlert alert={alert} />
            <div className={styles.actions}>
              <Button type="button" wide className={styles.fullOnNarrow} aria-disabled={sending || undefined} onClick={() => {
                if (!sending) setAsking(step.reissue);
              }}>{sending ? "発行し直しています…" : "設定用リンクを発行し直す"}</Button>
            </div>
          </section>
        );
      case "result":
        return (
          <Result result={step.result} single={mode === "single"} onSaveState={(save) => setStep((current) =>
            // 一度残せたことを確かめたら、CSVをもう一度ダウンロードしても、離れるときの確認は出さない。
            current.name === "result" && current.save !== "saved" ? { ...current, save } : current)}
            onAgain={() => leaveTo(() => restart(mode, false))} onLeave={() => leaveTo(() => router.push(usersHref))} />
        );
    }
  }

  return (
    <div className={styles.page}>
      <nav className={styles.tabs} aria-label="発行の方法">
        {([["single", "1人ずつ"], ["bulk", "まとめて"]] as const).map(([value, label]) => (
          <button key={value} type="button" aria-current={mode === value ? "page" : undefined} onClick={() => {
            // 入力・確認の間は、もう一方のタブを見ても入力を残す。
            if (mode !== value) leaveTo(() => restart(value, step.name === "input" || step.name === "confirm"));
          }}>{label}</button>
        ))}
      </nav>
      {content()}

      <ConfirmDialog open={leaving !== null} title="設定用リンクを保存せずに離れますか？" confirmLabel="保存せずに離れる"
        cancelLabel="この画面に戻る" onClose={() => setLeaving(null)} onConfirm={() => {
          const proceed = leaving?.proceed;
          flushSync(() => setLeaving(null));
          proceed?.();
        }}>
        <p>
          {mode === "single" ? "まだリンクをコピーしていません。"
            : step.name === "result" && step.save === "downloading" ? "配布用CSVを保存できたか、まだ確認していません。"
              : "CSVの保存も、全員分のコピーもまだです。"}
          離れると、リンクは二度と表示できません。渡せなかったときは、発行し直しが必要です。
        </p>
      </ConfirmDialog>
      <ConfirmDialog open={asking !== null} title={`${asking?.usernames.length ?? 0}人の設定用リンクを発行し直しますか？`}
        confirmLabel="発行し直す" onClose={() => setAsking(null)} onConfirm={() => {
          const input = asking;
          setAsking(null);
          if (input) void send({ operation: "reissue", input });
        }}>
        <ul className={manageStyles.notes}>
          <li>前回のリンクは使えなくなります。</li>
          <li>すでに自分でパスワードを設定した人と、その後に別の操作で発行し直した人は変えません。</li>
        </ul>
      </ConfirmDialog>
    </div>
  );
}
