import { departments, isDepartment, maxAccountsPerBatch, type YearRange } from "./account-options";
import {
  accountFieldLabels, textError, textLimits, usernameError,
  type AccountEntry, type AccountField, type BaseRole, type YearRanges,
} from "./account-form";

/**
 * 一括発行のCSV（画面遷移・状態遷移設計書 §3「一括発行のCSV」）の読み取り・確認と、ひな形・配布用CSVの作成。
 * ファイルはブラウザーの中だけで扱う。DBやサーバー専用の処理を含めない。
 */

/** 見出し。順序は問わず、名前で対応付ける。 */
const fields = Object.keys(accountFieldLabels) as AccountField[];
const fieldByLabel = new Map(fields.map((field) => [accountFieldLabels[field], field]));

/** 読み取るファイルの上限。100人分を各項目の上限まで入力しても、この大きさには届かない。 */
export const maxCsvBytes = 1024 * 1024;

const byteOrderMark = "\ufeff";
const roles: Readonly<Record<string, BaseRole>> = { 在校生: "student", 卒業生: "alumni", 学校職員: "staff" };

/** UTF-8（BOMの有無どちらも）として読み、読めなければ日本語版Excelの既定の Shift_JIS として読む。どちらでもなければ null。 */
export function decodeCsv(bytes: Uint8Array): string | null {
  for (const encoding of ["utf-8", "shift_jis"]) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      // 次の文字コードで読む。
    }
  }
  return null;
}

/**
 * CSVを行と列に分ける。引用符の中のカンマ・改行と、二重の引用符に対応する。
 * 空の行も1行として返す（行番号を、表計算ソフトの行番号とそろえるため）。引用符が閉じていなければ null。
 */
export function parseCsv(text: string): string[][] | null {
  const records: string[][] = [];
  let record: string[] = [];
  let value = "";
  let quoted = false;
  function endRecord() {
    records.push([...record, value]);
    record = [];
    value = "";
  }
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character !== '"') value += character;
      else if (text[index + 1] === '"') {
        value += '"';
        index++;
      } else quoted = false;
    } else if (character === '"' && value === "") quoted = true;
    else if (character === ",") {
      record.push(value);
      value = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index++;
      endRecord();
    } else value += character;
  }
  if (quoted) return null;
  if (value !== "" || record.length > 0) endRecord();
  return records;
}

/** 誤りの場所。行番号は表計算ソフトと同じ（見出しが1行目）。 */
export type CsvError = { row: number; column: string; message: string };
/** 読み取った1人分と、その行番号。 */
export type CsvAccount = { row: number; entry: AccountEntry };
/** 同じ照会情報を持つ行。同じ人の二重入力の可能性を知らせる。 */
export type DuplicateReference = { reference: string; rows: number[] };

export type CsvAccounts =
  | { kind: "accounts"; accounts: CsvAccount[]; duplicateReferences: DuplicateReference[] }
  | { kind: "invalid"; count: number; errors: CsvError[] }
  | { kind: "too_many"; count: number }
  /** 表として読めない、または1人も入力されていない。 */
  | { kind: "unreadable"; message: string };

type Row = { row: number; cells: string[] };
type Table = { header: string[]; rows: Row[] };

const isEmptyRow = (cells: readonly string[]) => cells.every((cell) => cell === "");

function readTable(text: string): Table | string {
  const records = parseCsv(text.startsWith(byteOrderMark) ? text.slice(1) : text);
  if (!records) return "引用符（\"）が閉じていないため、読み取れません。表計算ソフトで保存し直してください。";
  const [header = [], ...rest] = records.map((record) => record.map((cell) => cell.trim()));
  if (isEmptyRow(header)) return "1行目に見出しがありません。ひな形の見出しを使ってください。";
  const rows = rest.map((cells, index) => ({ row: index + 2, cells })).filter(({ cells }) => !isEmptyRow(cells));
  if (rows.length === 0) return "1人も入力されていません。2行目から入力してください。";
  return { header, rows };
}

/** 案内に出す入力値。長い値は途中までにする。 */
function shown(value: string): string {
  const characters = [...value];
  return `「${characters.length > 20 ? `${characters.slice(0, 20).join("")}…` : value}」`;
}

function headerErrors({ header, rows }: Table): CsvError[] {
  const errors: CsvError[] = [];
  header.forEach((label, index) => {
    if (label === "") {
      // 表計算ソフトが付ける、何も入力されていない列は無視する。
      const filled = rows.find(({ cells }) => cells[index]);
      if (filled) errors.push({ row: filled.row, column: `${index + 1}列目`, message: "見出しのない列に入力されています。" });
    } else if (!fieldByLabel.has(label)) {
      errors.push({ row: 1, column: shown(label), message: "使えない見出しです。ひな形の見出しを使ってください。" });
    } else if (header.indexOf(label) !== index) {
      errors.push({ row: 1, column: label, message: "同じ見出しが2つあります。" });
    }
  });
  for (const label of fieldByLabel.keys()) {
    if (!header.includes(label)) errors.push({ row: 1, column: label, message: "見出しがありません。" });
  }
  return errors;
}

function readYear(value: string, { min, max }: YearRange): number | null | { error: string } {
  if (value === "") return null;
  if (!/^\d{4}$/.test(value)) return { error: "西暦4桁の数字で入力してください。" };
  const year = Number(value);
  return year >= min && year <= max ? year : { error: `${min}〜${max}の範囲で入力してください。` };
}

/** CSVの全行を確認する。誤りは最初の1件で止めず、行の順にまとめて返す。 */
export function readAccounts(text: string, ranges: YearRanges): CsvAccounts {
  const table = readTable(text);
  if (typeof table === "string") return { kind: "unreadable", message: table };
  const { header, rows } = table;
  if (rows.length > maxAccountsPerBatch) return { kind: "too_many", count: rows.length };
  const invalidHeader = headerErrors(table);
  if (invalidHeader.length > 0) return { kind: "invalid", count: rows.length, errors: invalidHeader };

  const columnOf = Object.fromEntries(fields.map((field) => [field, header.indexOf(accountFieldLabels[field])])) as Record<AccountField, number>;
  const errors: CsvError[] = [];
  const accounts: CsvAccount[] = [];
  const firstRowOf = new Map<string, number>();
  for (const { row, cells } of rows) {
    const cell = (field: AccountField) => cells[columnOf[field]] ?? "";
    const found = new Map<AccountField, string>();
    if (cells.slice(header.length).some((value) => value !== "")) {
      errors.push({ row, column: "―", message: "見出しより多くの値があります。カンマを含む値は、表計算ソフトで入力し直してください。" });
    }

    const username = cell("username");
    const invalidUsername = username ? usernameError(username) : "入力してください。";
    const firstRow = firstRowOf.get(username);
    if (invalidUsername) found.set("username", invalidUsername);
    else if (firstRow !== undefined) found.set("username", `${firstRow}行目と同じログインIDです。`);
    else firstRowOf.set(username, row);

    for (const field of ["displayName", "privateRealName", "schoolReference"] as const) {
      const error = cell(field) ? textError(cell(field), textLimits[field]) : "入力してください。";
      if (error) found.set(field, error);
    }

    const role = cell("baseRole");
    const baseRole = Object.hasOwn(roles, role) ? roles[role] : undefined;
    if (!baseRole) {
      found.set("baseRole", `${role ? `${shown(role)}は使えません。` : ""}在校生・卒業生・学校職員のどれかを入力してください。`);
    }
    const graduating = cell("isGraduating");
    if (graduating !== "" && graduating !== "はい") found.set("isGraduating", "「はい」と入力するか、空欄にしてください。");
    else if (graduating && baseRole && baseRole !== "student") found.set("isGraduating", "在校生だけに指定できます。");

    const department = cell("department");
    if (department !== "" && !isDepartment(department)) {
      found.set("department", `${shown(department)}は使えません。${departments.join("・")}のどちらかを入力してください。`);
    }
    const years = {
      entryYear: readYear(cell("entryYear"), ranges.entryYear),
      graduationYear: readYear(cell("graduationYear"), ranges.graduationYear),
    };
    for (const field of ["entryYear", "graduationYear"] as const) {
      const year = years[field];
      if (typeof year === "object" && year) found.set(field, year.error);
    }
    const { entryYear, graduationYear } = years;
    if (typeof entryYear === "number" && typeof graduationYear === "number" && entryYear > graduationYear) {
      found.set("graduationYear", "入学年度以降の年度を入力してください。");
    }

    for (const field of fields) {
      const message = found.get(field);
      if (message) errors.push({ row, column: accountFieldLabels[field], message });
    }
    if (found.size === 0) {
      accounts.push({
        row,
        entry: {
          username, displayName: cell("displayName"), baseRole: baseRole!, isGraduating: graduating === "はい",
          privateRealName: cell("privateRealName"), schoolReference: cell("schoolReference"),
          department: isDepartment(department) ? department : null,
          entryYear: entryYear as number | null, graduationYear: graduationYear as number | null,
        },
      });
    }
  }
  if (errors.length > 0) return { kind: "invalid", count: rows.length, errors };
  return { kind: "accounts", accounts, duplicateReferences: findDuplicateReferences(accounts) };
}

function findDuplicateReferences(accounts: readonly CsvAccount[]): DuplicateReference[] {
  const rowsOf = new Map<string, number[]>();
  for (const { row, entry } of accounts) rowsOf.set(entry.schoolReference, [...rowsOf.get(entry.schoolReference) ?? [], row]);
  return [...rowsOf].filter(([, rows]) => rows.length > 1).map(([reference, rows]) => ({ reference, rows }));
}

export type CsvUsernames = { usernames: string[] } | { message: string };

/**
 * 発行し直す人のログインIDだけを読み取る（API-US-09）。発行の後に年度の範囲などが変わっていても使えるよう、ほかの列は確認しない。
 */
export function readUsernames(text: string): CsvUsernames {
  const table = readTable(text);
  if (typeof table === "string") return { message: table };
  const column = table.header.indexOf(accountFieldLabels.username);
  if (column < 0) return { message: "「ログインID」の列がありません。前回と同じCSVを選んでください。" };
  if (table.rows.length > maxAccountsPerBatch) {
    return { message: `${table.rows.length}人分あります。1回に発行し直せるのは${maxAccountsPerBatch}人までです。` };
  }
  const usernames: string[] = [];
  for (const { row, cells } of table.rows) {
    const username = cells[column] ?? "";
    if (usernameError(username)) return { message: `${row}行目のログインIDが正しくありません。前回と同じCSVを選んでください。` };
    if (usernames.includes(username)) return { message: `${row}行目のログインIDが重複しています。前回と同じCSVを選んでください。` };
    usernames.push(username);
  }
  return { usernames };
}

/** 数式として実行され得る値の先頭に `'` を付け、引用符で囲む。 */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** 日本語版Excelでも文字化けしないよう、BOM付きのUTF-8で書く。 */
function csvText(rows: readonly (readonly string[])[]): string {
  return byteOrderMark + rows.map((row) => row.map(csvCell).join(",") + "\r\n").join("");
}

/** ひな形。見本の行を残したまま発行しないよう、見出しだけにする。 */
export function accountTemplateCsv(): string {
  return csvText([fields.map((field) => accountFieldLabels[field])]);
}

/** 設定用リンクの期限（日本時間）。例：2026年12月31日 15:00 */
export function formatLinkExpiry(expiresAt: string): string {
  return new Intl.DateTimeFormat("ja-JP", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Tokyo" }).format(new Date(expiresAt));
}

/** 配布用CSV。値は、サーバーが返した登録済みのものだけを使う。 */
export function distributionCsv(
  links: readonly { privateRealName: string; username: string; setupUrl: string }[], expiresAt: string,
): string {
  const expiry = formatLinkExpiry(expiresAt);
  return csvText([
    ["実名", "ログインID", "設定用リンク", "期限"],
    ...links.map(({ privateRealName, username, setupUrl }) => [privateRealName, username, setupUrl, expiry]),
  ]);
}
