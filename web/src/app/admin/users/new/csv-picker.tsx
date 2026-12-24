"use client";

import { useRef, type ReactNode, type Ref } from "react";
import { decodeCsv, maxCsvBytes } from "@/admin/account-csv";
import { Button } from "@/components/ui";
import styles from "./account-issue.module.css";

/** `reading` は、選んだファイルを読み込んでいる間。前に選んだCSVを使わせないため、読み込みを始めた時点で渡す。 */
export type CsvFile = { name: string } & ({ reading: true } | { text: string } | { error: string });

async function readFile(file: File): Promise<Exclude<CsvFile, { reading: true }>> {
  const { name } = file;
  if (file.size > maxCsvBytes) return { name, error: "ファイルが大きすぎます。ひな形から作ったCSVを選んでください。" };
  try {
    const text = decodeCsv(new Uint8Array(await file.arrayBuffer()));
    return text === null
      ? { name, error: "文字を読み取れませんでした。UTF-8かShift_JISのCSVで保存し直してください。" }
      : { name, text };
  } catch {
    return { name, error: "ファイルを読み取れませんでした。保存し直してから、もう一度選んでください。" };
  }
}

/** CSVを選ぶボタンと、選んだファイルの表示。ファイルはブラウザーの中だけで読み、サーバーへ送らない。 */
export function CsvPicker({ name, buttonLabel, children, disabled = false, buttonRef, describedBy, onPick }: {
  /** 選択欄の名前。同じ画面に2つあるため、読み上げで区別できるようにする。 */
  name: string;
  buttonLabel: string;
  /** 選んだファイルの名前と補足。 */
  children: ReactNode;
  disabled?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  describedBy?: string;
  /** 選んだ直後（`reading`）と、読み込みが終わったときに呼ぶ。 */
  onPick: (file: CsvFile) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  /** 続けて選んだとき、先に選んだファイルの読み取りが後から終わっても使わない。 */
  const latest = useRef(0);
  return (
    <div className={styles.file}>
      <div className={styles.fileText} role="status">{children}</div>
      <input ref={input} type="file" accept=".csv,text/csv" hidden aria-label={name} onChange={async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        const order = ++latest.current;
        // 直して保存した同じファイルを、もう一度選べるようにする。
        event.target.value = "";
        onPick({ name: file.name, reading: true });
        const read = await readFile(file);
        if (order === latest.current) onPick(read);
      }} />
      <Button ref={buttonRef} type="button" variant="secondary" disabled={disabled} aria-describedby={describedBy}
        onClick={() => input.current?.click()}>{buttonLabel}</Button>
    </div>
  );
}
