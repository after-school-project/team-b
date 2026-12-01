import { and, eq, exists, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { recordAuditLogs } from "@/api/audit-log";
import type { db } from "@/db/client";
import { eventRequests, eventRevisions, events } from "@/db/content-schema";
import { eventEffectiveEndSql } from "./holding-state";

type Database = Pick<typeof db, "transaction">;

/** 開催終了・中止で自動取り下げた編集申請の取り下げ理由。申請詳細（EV-05）に表示する。 */
export const endedWithdrawalReason = "開催終了に伴い、自動で取り下げました。";
export const cancelledWithdrawalReason = "開催中止に伴い、自動で取り下げました。";

/** ロック待ちの上限・デッドロック。期限同期は読み書きの前処理なので、このときは同期を見送る。 */
const lockFailureCodes = new Set(["55P03", "40P01"]);

function isLockFailure(reason: unknown): boolean {
  const seen = new Set<Error>();
  // Drizzle は PostgreSQL の例外を cause に持つ Error で包む。
  for (let error = reason; error instanceof Error && !seen.has(error); error = error.cause) {
    seen.add(error);
    const code = "code" in error ? error.code : undefined;
    if (typeof code === "string" && lockFailureCodes.has(code)) return true;
  }
  return false;
}

/** 公開本体が未中止で、基準時刻が有効終了時刻以上のイベント。公開版への JOIN 後に使う。 */
function endedPublicEvent(at: SQL) {
  return and(
    isNotNull(events.publicRevisionId),
    isNull(events.cancelledAt),
    sql`${at} >= ${eventEffectiveEndSql()}`,
  );
}

const pendingEditRequest = and(eq(eventRequests.status, "pending"), eq(eventRequests.requestKind, "edit"));

/**
 * 開催終了の期限同期（DB・ER設計書 §7、ロードマップ「PoCの範囲」）。公開本体が有効終了時刻に達したイベントの
 * pending 編集申請を、システム処理として取り下げる。定期処理を置かず、本人のイベントの読み書きの前に、
 * 業務処理とは別の短いトランザクションで確定する（後続の業務処理が拒否されても同期は残る）。
 *
 * 本体→申請の順にロックした後のDB時刻（clock_timestamp）で終了を判定し直し、ロック待ちの前の時刻だけでは確定しない。
 * 取り下げた申請と本体の版を増やし、申請には取り下げ理由を、監査ログには開催終了を契機としたシステム処理として記録する。
 * 取り下げは通知しない（DB・ER設計書 §5）。ロックを取得できないときは同期を見送り、後続の処理の判定に任せる。
 *
 * @returns 取り下げた申請の件数。
 */
export async function withdrawRequestsOfEndedEvents(
  database: Database,
  scope: { authorId: string } | { eventId: string },
): Promise<number> {
  const inScope = "authorId" in scope ? eq(events.authorId, scope.authorId) : eq(events.id, scope.eventId);
  try {
    return await database.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
      const candidates = await tx.select({ id: events.id }).from(events)
        .innerJoin(eventRevisions, eq(eventRevisions.id, events.publicRevisionId))
        .where(and(inScope, endedPublicEvent(sql`clock_timestamp()`), exists(
          tx.select({ id: eventRequests.id }).from(eventRequests)
            .where(and(eq(eventRequests.eventId, events.id), pendingEditRequest)),
        )));
      if (candidates.length === 0) return 0;

      const candidateIds = candidates.map(({ id }) => id);
      await tx.execute(sql`SELECT id FROM events WHERE ${inArray(events.id, candidateIds)} ORDER BY id FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM event_requests
        WHERE ${and(inArray(eventRequests.eventId, candidateIds), pendingEditRequest)} ORDER BY id FOR UPDATE`);

      const ended = await tx.select({ id: events.id }).from(events)
        .innerJoin(eventRevisions, eq(eventRevisions.id, events.publicRevisionId))
        .where(and(inArray(events.id, candidateIds), endedPublicEvent(sql`clock_timestamp()`)));
      if (ended.length === 0) return 0;
      const endedIds = ended.map(({ id }) => id);

      const withdrawn = await tx.update(eventRequests).set({
        status: "withdrawn",
        version: sql`${eventRequests.version} + 1`,
        withdrawalReason: endedWithdrawalReason,
      }).where(and(inArray(eventRequests.eventId, endedIds), pendingEditRequest))
        .returning({ id: eventRequests.id, eventId: eventRequests.eventId, version: eventRequests.version });
      if (withdrawn.length === 0) return 0;

      await tx.update(events).set({ version: sql`${events.version} + 1` })
        .where(inArray(events.id, [...new Set(withdrawn.map(({ eventId }) => eventId))]));
      await recordAuditLogs(tx, withdrawn.map((request) => ({
        action: "event_request.auto_withdrawn" as const,
        actorId: null,
        targetId: request.id,
        before: { status: "pending" as const, version: request.version - 1 },
        after: { status: "withdrawn" as const, version: request.version },
        publicReason: endedWithdrawalReason,
        at: sql`clock_timestamp()`,
      })));
      return withdrawn.length;
    }, { isolationLevel: "read committed" });
  } catch (error) {
    if (isLockFailure(error)) return 0;
    throw error;
  }
}
