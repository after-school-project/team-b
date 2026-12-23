import { execFile, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

const webRoot = fileURLToPath(new URL("../../", import.meta.url));
const tsxCli = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));

/** 別プロセスの起動と型検査なしの TS 実行に時間がかかるため、混雑した環境でも打ち切らない長さにする。 */
const taskTimeoutMs = 60_000;

export type TaskResult = Omit<SpawnSyncReturns<string>, "pid" | "output"> & Partial<SpawnSyncReturns<string>>;

/**
 * 開発担当のコマンド（`npm run account:*`）を、npm と同じ入口（`scripts/run-task.ts`）で別プロセスとして実行する。
 * npm を介さず Node.js から直接起動するため、Windows でもシェルなしで動き、起動時間も短い。
 */
export function runAccountTask(task: string, args: readonly string[], env: Record<string, string>): TaskResult {
  return spawnSync(process.execPath, [tsxCli, "scripts/run-task.ts", task, ...args], {
    cwd: webRoot,
    encoding: "utf8",
    timeout: taskTimeoutMs,
    env: { ...process.env, ...env },
  });
}

/** `runAccountTask` と同じコマンドを、終了を待たずに始める。ほかの処理と同時に動かすテストで使う。 */
export function startAccountTask(task: string, args: readonly string[], env: Record<string, string>): Promise<TaskResult> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [tsxCli, "scripts/run-task.ts", task, ...args], {
      cwd: webRoot,
      encoding: "utf8",
      timeout: taskTimeoutMs,
      env: { ...process.env, ...env },
    }, (error, stdout, stderr) => resolve({
      // 0以外の終了コードは失敗として扱わず、`expectExit` で確認する。
      error: error && child.exitCode === null ? error : undefined,
      status: child.exitCode, signal: child.signalCode, stdout, stderr,
    }));
  });
}

/**
 * 終了コードを確認する。失敗時は、起動できなかった・時間切れ・別の終了コードのどれかを、標準エラーと一緒に示す。
 * コマンドは秘密値を出力しない（出力に含まれないことは各テストで確認する）ため、標準エラーをそのまま示してよい。
 */
export function expectExit(result: TaskResult, code: number): void {
  // 時間切れで停止した場合も、停止までに取得した標準エラーを原因の調査に使えるよう、どちらの失敗にも含める。
  const stderr = result.stderr ? `\n標準エラー:\n${result.stderr}` : "\n標準エラー: なし";
  expect(
    result.error,
    `コマンドを起動できないか時間切れになりました: ${result.error?.message ?? ""}${stderr}`,
  ).toBeUndefined();
  expect(result.status, `終了コード ${result.status ?? "なし"}（signal: ${result.signal ?? "なし"}）${stderr}`).toBe(code);
}
