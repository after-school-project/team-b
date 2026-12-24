"use client";

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { accountTemplateCsv, readUsernames, type CsvAccounts, type CsvError, type DuplicateReference } from "@/admin/account-csv";
import { maxAccountsPerBatch } from "@/admin/account-options";
import { Button, Field, FieldError, FieldHint, FieldLabel, TextInput } from "@/components/ui";
import { OutcomeAlert, type OutcomeAlertMessage } from "../../outcome-alert";
import { downloadTextFile } from "../link-output";
import styles from "./account-issue.module.css";
import { CsvPicker, useCsvReader, type CsvFile } from "./csv-picker";
import { DataTable, ErrorNotice, StepTitle, WarningNotice } from "./parts";

/** 選んだCSVと、読み取り・確認の結果。`refused` は、発行の要求が拒否された理由（発行済みのログインIDなど）。 */
export type SelectedCsv = { name: string; result: CsvAccounts | { kind: "reading" }; refused?: { title: string; help: string; errors: CsvError[] } };

export type ReissueInput = { batchId: string; usernames: string[] };

export function duplicateTitle(duplicates: readonly DuplicateReference[]): string {
  const groups = duplicates.map(({ reference, rows }) => `${rows.map((row) => `${row}行目`).join("・")}：${reference}`);
  return `学校の照会情報が重複しています（${groups.join("、")}）。`;
}

function ErrorTable({ errors }: { errors: readonly CsvError[] }) {
  return (
    <DataTable label="CSVの誤り" heads={[["行", 12], ["列", 30], ["理由", 58]]}
      rows={errors.map(({ row, column, message }, index) => ({ key: String(index), cells: [row, column, message] }))} />
  );
}

function CsvProblem({ csv: { result, refused } }: { csv: SelectedCsv }) {
  if (refused) {
    return (
      <>
        <ErrorNotice title={refused.title}><p>{refused.help}</p></ErrorNotice>
        {refused.errors.length > 0 ? <ErrorTable errors={refused.errors} /> : null}
      </>
    );
  }
  switch (result.kind) {
    case "reading":
      return null;
    case "unreadable":
      return <ErrorNotice title={result.message} />;
    case "too_many":
      return (
        <ErrorNotice title={`${result.count}人分あります。1回に発行できるのは${maxAccountsPerBatch}人までです。`}>
          <p>CSVを{Math.ceil(result.count / maxAccountsPerBatch)}つに分けて、1つずつ発行してください。</p>
        </ErrorNotice>
      );
    case "invalid":
      return (
        <>
          <ErrorNotice title={`${result.errors.length}か所に誤りがあります。`}>
            <p>表計算ソフトで直して保存し、CSVを選び直してください。直すまで確認へ進めません。</p>
          </ErrorNotice>
          <ErrorTable errors={result.errors} />
        </>
      );
    case "accounts":
      return result.duplicateReferences.length > 0 ? (
        <WarningNotice title={duplicateTitle(result.duplicateReferences)}>
          <span>同じ人を2回入力していないか確認してください。このまま発行もできます。</span>
        </WarningNotice>
      ) : null;
  }
}

function fileNote({ result, refused }: SelectedCsv): string {
  if (result.kind === "reading") return "読み込んでいます…";
  if (result.kind === "unreadable") return "読み取れませんでした。";
  if (result.kind !== "accounts") return `${result.count}人分`;
  return refused ? `${result.accounts.length}人分` : `${result.accounts.length}人分を読み込みました。`;
}

/** 「まとめて」の入力（AD-12）。CSVの誤りは画面で編集せず、直したCSVを選び直してもらう。 */
export function BulkInput({ csv, alert, reissuing, onSelect, onConfirm, onReissue }: {
  csv: SelectedCsv | null;
  /** 「前回の結果を受け取れなかった場合」の発行し直しが確定しなかった案内。 */
  alert: OutcomeAlertMessage | null;
  reissuing: boolean;
  onSelect: (file: File) => void;
  onConfirm: () => void;
  onReissue: (input: ReissueInput) => void;
}) {
  const ready = csv?.result.kind === "accounts" && !csv.refused;
  return (
    <section className={styles.section} aria-label="CSVの入力">
      <StepTitle step={1}>入力</StepTitle>
      <div className={styles.panel}>
        <div className={styles.group}>
          <div>
            <h3>1. ひな形に入力する</h3>
            <FieldHint>1行に1人ずつ、1回に{maxAccountsPerBatch}人まで発行できます。</FieldHint>
            {/* 保存したCSVには先頭の0が残らず、画面では消えたことに気づけないため、入力の前に案内する。 */}
            <FieldHint>
              Excelで0から始まる番号を入力すると、先頭の0が消えます。入力する前に、セルの表示形式を「文字列」にしてください。保存したCSVをExcelで開き直したときも消えるため、次の確認の画面で番号を確かめてください。
            </FieldHint>
          </div>
          <div>
            <Button type="button" variant="text"
              onClick={() => downloadTextFile("アカウント発行_ひな形.csv", accountTemplateCsv())}>ひな形（CSV）をダウンロード</Button>
          </div>
        </div>
        <div className={styles.group}>
          <div>
            <h3>2. CSVを選ぶ</h3>
            <FieldHint>文字コードはUTF-8とShift_JISに対応しています。Excelで保存したCSVもそのまま選べます。</FieldHint>
          </div>
          <CsvPicker name="発行するCSV" buttonLabel={csv ? "CSVを選び直す" : "CSVを選ぶ"} disabled={reissuing} onSelect={onSelect}>
            <p>{csv ? csv.name : "CSVを選んでください。"}</p>
            <p className={styles.small}>{csv ? fileNote(csv) : "選んだだけでは発行されません。"}</p>
          </CsvPicker>
          {csv ? <CsvProblem csv={csv} /> : null}
        </div>
      </div>
      {ready ? (
        <div className={styles.actions}>
          <Button type="button" wide className={styles.fullOnNarrow} disabled={reissuing} onClick={onConfirm}>確認へ進む</Button>
        </div>
      ) : null}
      <RecoverPanel alert={alert} sending={reissuing} onReissue={onReissue} />
    </section>
  );
}

const batchIdPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** 発行の途中で画面を閉じたときなどに、同じCSVと監査ログの一括処理IDから、設定用リンクを発行し直す入口。 */
function RecoverPanel({ alert, sending, onReissue }: {
  alert: OutcomeAlertMessage | null;
  sending: boolean;
  onReissue: (input: ReissueInput) => void;
}) {
  const id = useId();
  const picker = useRef<HTMLButtonElement>(null);
  const batchInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  /** `usernames` は、読み込みが終わるまで null。その間は発行し直せない。 */
  const [csv, setCsv] = useState<{ name: string; usernames: string[] | null } | null>(null);
  const [batchId, setBatchId] = useState("");
  const [errors, setErrors] = useState<{ csv?: string; batchId?: string }>({});

  function pick(file: CsvFile) {
    if ("reading" in file) {
      setCsv({ name: file.name, usernames: null });
      setErrors((current) => ({ ...current, csv: undefined }));
      return;
    }
    const read = "error" in file ? { message: file.error } : readUsernames(file.text);
    setCsv("usernames" in read ? { name: file.name, usernames: read.usernames } : null);
    setErrors((current) => ({ ...current, csv: "message" in read ? read.message : undefined }));
  }

  const reader = useCsvReader(pick);
  const reading = csv !== null && csv.usernames === null;

  function submit() {
    if (sending || reading) return;
    const value = batchId.trim();
    const found = {
      csv: csv ? undefined : errors.csv ?? "前回と同じCSVを選んでください。",
      batchId: !value ? "一括処理IDを入力してください。"
        : batchIdPattern.test(value) ? undefined : "一括処理IDの形が正しくありません。監査ログの値をそのまま貼り付けてください。",
    };
    flushSync(() => setErrors(found));
    if (found.csv) picker.current?.focus();
    else if (found.batchId) batchInput.current?.focus();
    else if (csv?.usernames) onReissue({ batchId: value.toLowerCase(), usernames: csv.usernames });
  }

  return (
    <div className={styles.panel}>
      <div className={styles.group}>
        <div>
          <Button type="button" variant="text" aria-expanded={open} aria-controls={`${id}-recover`}
            onClick={() => setOpen((current) => !current)}>前回の結果を受け取れなかった場合</Button>
          <FieldHint className={styles.recoverHint}>
            発行の途中で画面を閉じたときは、ここから設定用リンクを発行し直せます。期限までに設定しなかった人へ、まとめて発行し直すときにも使えます。
          </FieldHint>
        </div>
      </div>
      <form id={`${id}-recover`} className={styles.group} hidden={!open} method="post" noValidate aria-label="設定用リンクの発行し直し"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}>
        <OutcomeAlert alert={alert} />
        <Field>
          <FieldLabel id={`${id}-csv`} required>前回と同じCSV</FieldLabel>
          {errors.csv ? <FieldError id={`${id}-csv-error`}>{errors.csv}</FieldError> : null}
          <CsvPicker name="前回と同じCSV" buttonLabel="CSVを選ぶ" disabled={sending} buttonRef={picker} onSelect={(file) => void reader.read(file)}
            describedBy={`${id}-csv${errors.csv ? ` ${id}-csv-error` : ""}`}>
            <p>{csv ? `${csv.name}（${csv.usernames ? `${csv.usernames.length}人分` : "読み込んでいます…"}）` : "まだ選んでいません。"}</p>
          </CsvPicker>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-batch`} required>一括処理ID</FieldLabel>
          <FieldHint id={`${id}-batch-help`}>監査ログで、前回の発行（または再発行）の記録を開くと表示されます。</FieldHint>
          {errors.batchId ? <FieldError id={`${id}-batch-error`}>{errors.batchId}</FieldError> : null}
          <TextInput ref={batchInput} id={`${id}-batch`} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
            value={batchId} disabled={sending} aria-invalid={errors.batchId ? true : undefined}
            aria-describedby={[errors.batchId && `${id}-batch-error`, `${id}-batch-help`].filter(Boolean).join(" ")}
            onChange={(event) => {
              setBatchId(event.target.value);
              setErrors((current) => ({ ...current, batchId: undefined }));
            }} />
          {/* 選んだCSVを残したまま確かめられるよう、別のタブで開く。 */}
          <p className={styles.textLink}><a href="/admin/audit-logs" target="_blank" rel="noopener">監査ログを開く（新しいタブ）</a></p>
        </Field>
        <div>
          <Button type="submit" variant="dangerQuiet" className={styles.outlined} aria-disabled={sending || reading || undefined}>
            {sending ? "発行し直しています…" : "設定用リンクを発行し直す"}
          </Button>
        </div>
      </form>
    </div>
  );
}
