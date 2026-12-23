import { createHmac } from "node:crypto";

/**
 * サーバーの秘密値を使うHMAC（SHA-256）。DBに残す値から元の入力を推測できないようにする。
 * 同じ秘密値を別の用途に使い回しても値が一致しないよう、用途（purpose）を必ず分ける。
 */
export function keyedDigest(secret: string, purpose: string, values: readonly string[]): string {
  if (!secret) throw new Error("秘密値を設定してください。");
  // 値の区切りを一意にするため、連結せずJSONの配列にする。
  return createHmac("sha256", secret).update(JSON.stringify([purpose, ...values])).digest("base64url");
}
