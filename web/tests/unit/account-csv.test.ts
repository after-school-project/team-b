import { describe, expect, it } from "vitest";
import {
  accountTemplateCsv, decodeCsv, distributionCsv, formatLinkExpiry, parseCsv, readAccounts, readUsernames,
} from "../../src/admin/account-csv";
import { emptyAccountForm, readAccountForm, type AccountFormValues } from "../../src/admin/account-form";
import { accountYearRanges } from "../../src/admin/account-options";

/** アカウント発行の入力の確認とCSV（#170 AC-03・04・13・21）。 */

const years = accountYearRanges(new Date("2026-12-24T00:00:00Z"));
const header = "ログインID,表示名,所属,卒業予定,実名,学校の照会情報,学科,入学年度,卒業年度";
const valid = "demo_001,はな,在校生,はい,架空 花子,DEMO-0001,情報技術科,2025,2027";
const read = (...rows: string[]) => readAccounts([header, ...rows].join("\r\n") + "\r\n", years);
const errorsOf = (...rows: string[]) => {
  const result = read(...rows);
  if (result.kind !== "invalid") throw new Error(`誤りがあるはずの結果が ${result.kind} でした。`);
  return result.errors;
};

describe("CSVの読み取り", () => {
  it("UTF-8（BOMの有無）とShift_JISを読み、どちらでもなければ拒否する", () => {
    const utf8 = new TextEncoder().encode("表示名");
    expect(decodeCsv(utf8)).toBe("表示名");
    expect(decodeCsv(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))?.replace("\ufeff", "")).toBe("表示名");
    expect(decodeCsv(new Uint8Array([0x95, 0x5c, 0x8e, 0xa6, 0x96, 0xbc]))).toBe("表示名");
    expect(decodeCsv(new Uint8Array([0x95, 0xff, 0xff]))).toBeNull();
  });

  it("引用符の中のカンマ・改行・二重の引用符を値として読む", () => {
    expect(parseCsv('a,"b,1","c\r\n2","d""3"\n\ne')).toEqual([["a", "b,1", "c\r\n2", 'd"3'], [""], ["e"]]);
    expect(parseCsv('a,"b')).toBeNull();
  });

  it("全項目と、任意の項目が空の行を読み、前後の空白を除く", () => {
    expect(read(valid, " demo_002 , そら ,卒業生,,架空 空,DEMO-0002,,,")).toEqual({
      kind: "accounts", duplicateReferences: [], accounts: [
        { row: 2, entry: {
          username: "demo_001", displayName: "はな", baseRole: "student", isGraduating: true, privateRealName: "架空 花子",
          schoolReference: "DEMO-0001", department: "情報技術科", entryYear: 2025, graduationYear: 2027,
        } },
        { row: 3, entry: {
          username: "demo_002", displayName: "そら", baseRole: "alumni", isGraduating: false, privateRealName: "架空 空",
          schoolReference: "DEMO-0002", department: null, entryYear: null, graduationYear: null,
        } },
      ],
    });
  });

  it("BOM付き・列の順序違い・末尾の空の列と空行を受け付け、行番号を表計算ソフトとそろえる", () => {
    const text = "\ufeff実名,ログインID,表示名,所属,卒業予定,学校の照会情報,学科,入学年度,卒業年度,,\r\n,,,,,,,,,,\r\n"
      + "架空 花子,demo_001,はな,学校職員,,DEMO-1,,,,,\r\n,,,,,,,,,,\r\n";
    const result = readAccounts(text, years);
    expect(result).toMatchObject({ kind: "accounts", accounts: [{ row: 3, entry: { username: "demo_001", baseRole: "staff" } }] });
  });

  it("誤りを最初の1件で止めず、行と列を付けてまとめて返す", () => {
    const errors = errorsOf(valid, "Demo_2,,教員,yes,架空,DEMO-2,普通科,25,2099", "demo_001,そら,学校職員,はい,架空,DEMO-3,,2026,2025");
    expect(errors.map(({ row, column }) => [row, column])).toEqual([
      [3, "ログインID"], [3, "表示名"], [3, "所属"], [3, "卒業予定"], [3, "学科"], [3, "入学年度"], [3, "卒業年度"],
      [4, "ログインID"], [4, "卒業予定"], [4, "卒業年度"],
    ]);
    expect(errors.map(({ message }) => message)).toEqual([
      "大文字は使えません。小文字の英数字と_で入力してください。", "入力してください。",
      "「教員」は使えません。在校生・卒業生・学校職員のどれかを入力してください。", "「はい」と入力するか、空欄にしてください。",
      "「普通科」は使えません。高度専門士情報科・情報技術科のどちらかを入力してください。", "西暦4桁の数字で入力してください。",
      "2024〜2030の範囲で入力してください。",
      "2行目と同じログインIDです。", "在校生だけに指定できます。", "入学年度以降の年度を入力してください。",
    ]);
  });

  it("文字数はコードポイントで数え、改行を含む値を拒否する", () => {
    expect(read(`demo_001,${"𠮷".repeat(50)},在校生,,架空,DEMO-1,,,`).kind).toBe("accounts");
    expect(errorsOf(`demo_001,${"あ".repeat(51)},在校生,,"架空\n花子",DEMO-1,,,`).map(({ column, message }) => [column, message])).toEqual([
      ["表示名", "50文字以内で入力してください。"], ["実名", "改行を取り除いてください。"],
    ]);
  });

  it("見出しの不足・重複・使えない見出しを、1行目の誤りとして返す", () => {
    const result = readAccounts("ログインID,ログインID,メール\ndemo_001,x,y\n", years);
    if (result.kind !== "invalid") throw new Error("見出しの誤りがあるはずです。");
    expect(result.errors).toContainEqual({ row: 1, column: "ログインID", message: "同じ見出しが2つあります。" });
    expect(result.errors).toContainEqual({ row: 1, column: "「メール」", message: "使えない見出しです。ひな形の見出しを使ってください。" });
    expect(result.errors).toContainEqual({ row: 1, column: "実名", message: "見出しがありません。" });
  });

  it("見出しより多い値を、黙って捨てない", () => {
    expect(errorsOf(`${valid},はみ出した値`)).toEqual([expect.objectContaining({ row: 2, column: "―" })]);
  });

  it("100人までを受け付け、超えた人数を示す", () => {
    const rows = (count: number) => Array.from({ length: count }, (_, index) => `demo_${index},名前,在校生,,架空,DEMO-${index},,,`);
    expect(read(...rows(100))).toMatchObject({ kind: "accounts", accounts: { length: 100 } });
    expect(read(...rows(101))).toEqual({ kind: "too_many", count: 101 });
  });

  it("空のファイル・見出しだけ・閉じていない引用符を、読み取れないとして案内する", () => {
    for (const text of ["", "\r\n", `${header}\r\n`, `${header}\r\n,,,,,,,,\r\n`, `${header}\r\n"demo_001`]) {
      expect(readAccounts(text, years).kind).toBe("unreadable");
    }
  });

  it("照会情報の重複は、誤りにせず知らせる", () => {
    expect(read("demo_001,あ,在校生,,架空,DEMO-9,,,", "demo_002,い,在校生,,架空,DEMO-8,,,", "demo_003,う,在校生,,架空,DEMO-9,,,"))
      .toMatchObject({ kind: "accounts", duplicateReferences: [{ reference: "DEMO-9", rows: [2, 4] }] });
  });

  it("発行し直すログインIDは、ほかの列の範囲が変わっていても読み取る", () => {
    expect(readUsernames(`${header}\ndemo_001,はな,在校生,,架空,DEMO-1,旧学科,1999,1998\n\ndemo_002`)).toEqual({ usernames: ["demo_001", "demo_002"] });
    for (const text of ["表示名\nはな", "ログインID\nDEMO", "ログインID\ndemo_001\ndemo_001", ""]) {
      expect(readUsernames(text)).toHaveProperty("message");
    }
  });
});

describe("CSVの作成", () => {
  it("ひな形は見出しだけで、そのまま読み取れる", () => {
    const template = accountTemplateCsv();
    expect(template.startsWith("\ufeff")).toBe(true);
    expect(parseCsv(template.slice(1))).toEqual([header.split(",")]);
    expect(readAccounts(template + valid, years).kind).toBe("accounts");
  });

  it("配布用CSVは期限を日本時間で書き、数式として実行され得る値を無害にする", () => {
    const expiresAt = "2026-12-31T15:30:00.000Z";
    expect(formatLinkExpiry(expiresAt)).toBe("2027年1月1日 0:30");
    const setupUrl = "https://school.example/setup#token";
    const csv = distributionCsv([
      { privateRealName: '=HYPERLINK("x")', username: "demo_001", setupUrl }, { privateRealName: "架空, 花子", username: "demo_002", setupUrl },
    ], expiresAt);
    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(parseCsv(csv.slice(1))).toEqual([
      ["実名", "ログインID", "設定用リンク", "期限"],
      ["'=HYPERLINK(\"x\")", "demo_001", setupUrl, "2027年1月1日 0:30"], ["架空, 花子", "demo_002", setupUrl, "2027年1月1日 0:30"],
    ]);
  });
});

describe("1人ずつの入力", () => {
  const filled: AccountFormValues = {
    ...emptyAccountForm, username: " demo_001 ", displayName: " はな ", baseRole: "student", isGraduating: true,
    privateRealName: "架空 花子", schoolReference: "DEMO-1", department: "情報技術科", entryYear: "2025", graduationYear: "2027",
  };

  it("送信する形に直し、未設定の選択肢は null にする", () => {
    expect(readAccountForm(filled)).toEqual({ entry: {
      username: "demo_001", displayName: "はな", baseRole: "student", isGraduating: true, privateRealName: "架空 花子",
      schoolReference: "DEMO-1", department: "情報技術科", entryYear: 2025, graduationYear: 2027,
    } });
    expect(readAccountForm({ ...filled, baseRole: "staff", department: "", entryYear: "", graduationYear: "" })).toMatchObject({
      entry: { baseRole: "staff", isGraduating: false, department: null, entryYear: null, graduationYear: null },
    });
  });

  it("必須の項目と年度の前後を確認する", () => {
    expect(readAccountForm(emptyAccountForm)).toEqual({ errors: {
      username: "ログインIDを入力してください。", displayName: "表示名を入力してください。", baseRole: "所属を選んでください。",
      privateRealName: "実名を入力してください。", schoolReference: "学校の照会情報を入力してください。",
    } });
    expect(readAccountForm({ ...filled, entryYear: "2027", graduationYear: "2026" })).toEqual({
      errors: { graduationYear: "入学年度以降の年度を選んでください。" },
    });
    expect(readAccountForm({ ...filled, entryYear: "2026", graduationYear: "2026" })).toHaveProperty("entry");
  });
});
