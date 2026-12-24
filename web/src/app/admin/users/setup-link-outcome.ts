import { submitOutcome, type SubmitOutcome } from "../submit-outcome";

/**
 * アカウントの発行と設定用リンクの発行し直し（API-US-07〜09）の応答を、画面の次の動作に変換する。
 * 画面（クライアント）から使うため、DBやサーバー専用の処理を読み込まない。
 */

export type SetupLink = {
  userId: string;
  username: string;
  /** プロフィールが非表示なら null。 */
  displayName: string | null;
  baseRole: "student" | "alumni" | "staff";
  privateRealName: string;
  setupUrl: string;
};

const skipReasons = {
  not_found: "このログインIDは発行されていません。",
  not_allowed: "学校管理者など、この画面では発行し直せないアカウントです。",
  already_set: "本人がパスワードを設定済みです。そのパスワードでログインできます。",
  batch_mismatch: "指定した一括処理の対象ではないか、その後に再発行されています。監査ログで確認してください。",
} as const;
export type SkipReason = keyof typeof skipReasons;
export type Skipped = { username: string; reason: SkipReason };

export function skipReasonText(reason: SkipReason): string {
  return skipReasons[reason];
}

export type FieldProblem = { path: string; code: string; message: string };

export type SetupLinkOutcome =
  /** 確定し、設定用リンクを受け取った。1人も対象がいなければ `links` は空、`expiresAt` は null。 */
  | { kind: "issued"; links: SetupLink[]; expiresAt: string | null; skipped: Skipped[]; version: number | null }
  /** 以前の同じ操作が確定済み。設定用リンクは二度と受け取れない。`resourceId` は一括処理ID（1人の再発行では利用者ID）。 */
  | { kind: "replayed"; resourceId: string; count: number; version: number | null }
  /** 発行済みのログインIDがあり、誰も発行していない。 */
  | { kind: "taken"; fields: FieldProblem[] }
  | { kind: "rejected"; fields: FieldProblem[] }
  | Exclude<SubmitOutcome<never>, { kind: "done" | "invalid" }>;

type Body = {
  data?: { operation?: Record<string, unknown>; links?: unknown; expiresAt?: unknown; skipped?: unknown };
  meta?: { replayed?: unknown };
  error?: { code?: unknown; fields?: unknown };
} | null;

function isSetupLink(value: unknown): value is SetupLink {
  const link = value as Partial<Record<keyof SetupLink, unknown>> | null;
  return typeof link?.userId === "string" && typeof link.username === "string" && typeof link.privateRealName === "string"
    && typeof link.setupUrl === "string" && link.setupUrl !== ""
    && (link.displayName === null || typeof link.displayName === "string")
    && (link.baseRole === "student" || link.baseRole === "alumni" || link.baseRole === "staff");
}

function isSkipped(value: unknown): value is Skipped {
  const skipped = value as Partial<Record<keyof Skipped, unknown>> | null;
  return typeof skipped?.username === "string" && typeof skipped.reason === "string" && Object.hasOwn(skipReasons, skipped.reason);
}

function fieldProblems(body: Body): FieldProblem[] {
  const fields = body?.error?.fields;
  return Array.isArray(fields) ? fields.filter((field): field is FieldProblem =>
    typeof field?.path === "string" && typeof field.code === "string" && typeof field.message === "string") : [];
}

/** 2xx でも、全員分のリンクを読み取れるまでは確定とみなさない（リンクは二度と受け取れないため、同じ再送キーで確認し直す）。 */
export function setupLinkOutcome(status: number, value: unknown): SetupLinkOutcome {
  const body = value as Body;
  if (status >= 200 && status < 300) {
    const { operation, links, expiresAt, skipped } = body?.data ?? {};
    const resourceId = (operation?.resource as { id?: unknown } | undefined)?.id;
    // 1人の再発行（API-US-08）の結果には、人数が含まれない。
    const count = operation?.affectedCount ?? 1;
    const version = typeof operation?.version === "number" ? operation.version : null;
    if (typeof resourceId !== "string" || typeof count !== "number") return { kind: "unconfirmed" };
    if (body?.meta?.replayed === true) return { kind: "replayed", resourceId, count, version };
    if (!Array.isArray(links) || !links.every(isSetupLink) || links.length !== count) return { kind: "unconfirmed" };
    if (links.length > 0 ? typeof expiresAt !== "string" || Number.isNaN(Date.parse(expiresAt)) : expiresAt !== null) {
      return { kind: "unconfirmed" };
    }
    if (skipped !== null && !(Array.isArray(skipped) && skipped.every(isSkipped))) return { kind: "unconfirmed" };
    return { kind: "issued", links, expiresAt: expiresAt as string | null, skipped: skipped ?? [], version };
  }
  if (status === 409 && body?.error?.code === "USERNAME_TAKEN") return { kind: "taken", fields: fieldProblems(body) };
  if (status === 422) return { kind: "rejected", fields: fieldProblems(body) };
  return submitOutcome<never>(status, body, []) as SetupLinkOutcome;
}

/** `accounts.3.username` の形の場所を、何人目のどの項目かに分ける。 */
export function accountFieldPath(path: string): { index: number; field: string } | null {
  const match = /^accounts\.(\d+)\.(\w+)$/.exec(path);
  return match ? { index: Number(match[1]), field: match[2] } : null;
}
