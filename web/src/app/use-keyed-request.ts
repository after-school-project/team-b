"use client";

import { useRef, useState } from "react";

/**
 * 再送キーを付けた送信。送信中の二重送信を防ぎ、成功を確認できるまでは、同じ内容なら同じ再送キーで送り直す。
 * 結果を確認できなかった後の送り直しが、ログイン切れなどで拒否されても、次の送信で同じ操作として確認できるようにするため。
 * `toOutcome` は応答の状態コード・本文（読み取れなければ null）・`Retry-After` を、画面の次の動作に変換する。
 */
export function useKeyedRequest<Outcome extends { kind: string }>(
  url: string, toOutcome: (status: number, body: unknown, retryAfter: string | null) => Outcome, method: "POST" | "PATCH" = "POST",
) {
  type Result = Outcome | { kind: "unconfirmed" };
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const pending = useRef<{ body: string; key: string } | null>(null);

  /** 送信する。既に送信中なら何もせず null を返す。 */
  async function submit(input: unknown): Promise<Result | null> {
    if (sendingRef.current) return null;
    const body = JSON.stringify(input);
    const key = pending.current?.body === body ? pending.current.key : crypto.randomUUID();
    pending.current = { body, key };
    sendingRef.current = true;
    setSending(true);
    try {
      let outcome: Result;
      let succeeded = false;
      try {
        const response = await fetch(url, {
          method, headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
        });
        succeeded = response.ok;
        outcome = toOutcome(response.status, await response.json().catch(() => null), response.headers.get("Retry-After"));
      } catch {
        // 送信できたか分からない（通信の途中切断を含む）。
        outcome = { kind: "unconfirmed" };
      }
      if (succeeded && outcome.kind !== "unconfirmed") pending.current = null;
      return outcome;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return { sending, submit };
}
