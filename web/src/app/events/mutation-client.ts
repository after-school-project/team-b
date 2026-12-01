/** イベント画面（フォーム・申請操作）から更新APIを呼ぶクライアント側の共通処理。 */

export type FieldName =
  "title" | "description" | "startsAt" | "endsAt" | "format" | "venue" | "participationInfo" | "externalUrl";
export type FieldErrors = Partial<Record<FieldName, string>>;
export type ApiEnvelope<T> = {
  data?: T;
  error?: { code?: string; message?: string; fields?: { path: string; message: string }[] };
};
export type MutationResult = { resource: { type: "event" | "event_request"; id: string }; state: string };
export type PendingMutation = { path: string; method: string; body: string; key: string };

export class SubmitError extends Error {
  constructor(message: string, readonly fields: FieldErrors = {}) {
    super(message);
  }
}

const fieldNames = new Set<string>(["title", "description", "startsAt", "endsAt", "format", "venue", "participationInfo", "externalUrl"]);

/** 再送キーは同じ宛先・同じ本文の再試行だけで使い回し、入力を変えたら新しいキーにする（API設計書 §3）。 */
export async function sendMutation(
  path: string,
  value: unknown,
  pending: { current: PendingMutation | null },
  method: "POST" | "PATCH" = "POST",
): Promise<MutationResult> {
  const body = JSON.stringify(value);
  const previous = pending.current;
  const key = previous?.path === path && previous.method === method && previous.body === body
    ? previous.key : crypto.randomUUID();
  pending.current = { path, method, body, key };
  let response: Response;
  let result: ApiEnvelope<MutationResult>;
  try {
    response = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body,
    });
    result = await response.json();
  } catch {
    throw new SubmitError("通信に失敗しました。時間をおいて再試行してください。");
  }
  if (!response.ok || !result.data) {
    const fields: FieldErrors = {};
    for (const field of result.error?.fields ?? []) {
      const name = field.path.replace(/^content\./, "");
      if (fieldNames.has(name)) fields[name as FieldName] ??= field.message;
    }
    throw new SubmitError(result.error?.message ?? "処理に失敗しました。時間をおいて再試行してください。", fields);
  }
  return result.data;
}
