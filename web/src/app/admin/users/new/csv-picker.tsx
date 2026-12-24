"use client";

import { useEffect, useRef, type ReactNode, type Ref } from "react";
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

/**
 * 選んだCSVを読み込む。続けて選んだとき、先に選んだファイルの読み込みが後から終わっても使わない。
 * タブの切り替えで選択欄が作り直されても順序を保てるよう、読み込んだ内容を持つコンポーネントで使う。
 * `onPick` は、選んだ直後（`reading`）と、読み込みが終わったときに呼ぶ。
 */
export function useCsvReader(onPick: (file: CsvFile) => void) {
  const latest = useRef(0);
  // 読み込みの間に画面が変わっていても、今の状態で処理する。
  const picked = useRef(onPick);
  useEffect(() => { picked.current = onPick; });
  return {
    async read(file: File) {
      const order = ++latest.current;
      picked.current({ name: file.name, reading: true });
      const result = await readFile(file);
      if (order === latest.current) picked.current(result);
    },
    /** 読み込み中の内容を使わない。読み込んだ内容を消すときに呼ぶ。 */
    cancel() {
      latest.current++;
    },
  };
}

/** CSVを選ぶボタンと、選んだファイルの表示。ファイルはブラウザーの中だけで読み、サーバーへ送らない。 */
export function CsvPicker({ name, buttonLabel, children, disabled = false, buttonRef, describedBy, onSelect }: {
  /** 選択欄の名前。同じ画面に2つあるため、読み上げで区別できるようにする。 */
  name: string;
  buttonLabel: string;
  /** 選んだファイルの名前と補足。 */
  children: ReactNode;
  disabled?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  describedBy?: string;
  onSelect: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={styles.file}>
      <div className={styles.fileText} role="status">{children}</div>
      <input ref={input} type="file" accept=".csv,text/csv" hidden aria-label={name} onChange={(event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        // 直して保存した同じファイルを、もう一度選べるようにする。
        event.target.value = "";
        onSelect(file);
      }} />
      <Button ref={buttonRef} type="button" variant="secondary" disabled={disabled} aria-describedby={describedBy}
        onClick={() => input.current?.click()}>{buttonLabel}</Button>
    </div>
  );
}
