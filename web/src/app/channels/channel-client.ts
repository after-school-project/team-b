/** チャンネルの画面（CH-01〜03）から業務APIを呼ぶ、ブラウザー側の共通処理。 */

type Envelope<T> = {
  data?: T;
  error?: { code: string; fields?: { path: string; code?: string; message: string }[] };
  meta?: { page?: { nextCursor: string | null } };
};

export type PostResult =
  /** 確定した。`id` は作成・更新した対象のID。 */
  | { kind: "done"; id: string }
  /** 確定したか確認できない。同じ内容で送り直すと、同じ再送キーで結果を確認する。 */
  | { kind: "unconfirmed" }
  | { kind: "rejected"; status: number; code: string; fields: { path: string; code?: string; message: string }[] };

/** 結果を確認できていない送信。同じ宛先・同じ本文の送り直しだけで再送キーを使い回す（API設計書 §3）。 */
export type PendingPost = { current: { path: string; body: string; key: string } | null };

export async function post(path: string, input: unknown, pending: PendingPost, type: string): Promise<PostResult> {
  const body = JSON.stringify(input);
  const key = pending.current?.path === path && pending.current.body === body ? pending.current.key : crypto.randomUUID();
  pending.current = { path, body, key };
  try {
    const response = await fetch(path, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
    });
    const result = await response.json() as Envelope<{ resource?: { type?: unknown; id?: unknown } }> | null;
    if (response.ok) {
      const resource = result?.data?.resource;
      if (resource?.type !== type || typeof resource.id !== "string") return { kind: "unconfirmed" };
      pending.current = null;
      return { kind: "done", id: resource.id };
    }
    if (!result?.error || response.status >= 500) return { kind: "unconfirmed" };
    pending.current = null;
    return { kind: "rejected", status: response.status, code: result.error.code, fields: result.error.fields ?? [] };
  } catch {
    return { kind: "unconfirmed" };
  }
}

/** 取得する。できなければ null。 */
export async function get<T>(path: string): Promise<{ data: T; nextCursor: string | null } | null> {
  try {
    const response = await fetch(path, { cache: "no-store" });
    if (!response.ok) return null;
    const body = await response.json() as Envelope<T> | null;
    return body?.data === undefined ? null : { data: body.data, nextCursor: body.meta?.page?.nextCursor ?? null };
  } catch {
    return null;
  }
}
