import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { recordAuditLog } from "@/api/audit-log";
import { assertExpectedVersion, commitMutation } from "@/api/mutation";
import { recordNotification } from "@/api/notifications";
import { expectedVersion, optionalReason, type MutationRequest } from "@/api/request";
import { ApiError } from "@/api/response";
import { loadAccessState, requireActive, type AccessReader } from "@/auth/access";
import { authorizeAdminEntry, requireAdmin } from "@/auth/admin";
import type { db } from "@/db/client";
import { eventRequests, eventRevisions, events } from "@/db/content-schema";
import { eventVisibilityScope, managedEventAccess } from "./admin";
import { eventExactEndsAt, resolveEventHoldingState } from "./holding-state";
import { needsDateCorrection } from "./my-events";
import { withEndedEventSync } from "./request-expiry";

/** API設計書 §11 ReviewDecision。イベントの却下理由の必須は `requireEventRejectionReason` で確認する。 */
export const eventDecisionInput = z.strictObject({
  expectedVersion,
  decision: z.enum(["approve", "reject"]),
  reason: optionalReason,
});

/** API設計書 §11 VisibilityChange。お知らせ・イベントの理由は任意で、sourceCaseId は受け付けない。 */
export const eventVisibilityInput = z.strictObject({
  expectedVersion,
  visibility: z.enum(["hidden", "public"]),
  reason: optionalReason,
});

type DecisionInput = z.output<typeof eventDecisionInput>;
type VisibilityInput = z.output<typeof eventVisibilityInput>;
type Database = Pick<typeof db, "transaction">;

/** イベントの却下には空白以外の理由が必要（422。AC-01）。 */
export function requireEventRejectionReason(input: DecisionInput): void {
  if (input.decision === "reject" && input.reason === null) {
    throw new ApiError("VALIDATION_FAILED", {
      fields: [{ path: "reason", code: "missing_reason", message: "却下の理由を入力してください。" }],
    });
  }
}

async function reviewTarget(reader: AccessReader, requestId: string) {
  const [row] = await reader.select({ request: eventRequests, event: events, startsAt: eventRevisions.startsAt })
    .from(eventRequests)
    .innerJoin(events, eq(events.id, eventRequests.eventId))
    .innerJoin(eventRevisions, eq(eventRevisions.id, eventRequests.revisionId))
    .where(eq(eventRequests.id, requestId));
  return row;
}

/**
 * 審査の対象と実行者の関係を確認する。職員は即時公開で申請を作らないため、在校生・卒業生主催の申請だけが対象。
 * 自己審査は、在校生・卒業生兼アプリ管理者でも禁止する（SEC-05）。版番号・状態の確認より先に行う。
 */
async function authorizeDecision(reader: AccessReader, actorId: string, requestId: string) {
  const target = await reviewTarget(reader, requestId);
  if (!target || target.event.originKind === "staff") throw new ApiError("NOT_FOUND");
  if (target.event.authorId === actorId) throw new ApiError("FORBIDDEN");
  return target;
}

/** 公開本体の開催状態。`now` はロック取得後の確定時刻。 */
async function publicHoldingState(reader: AccessReader, event: typeof events.$inferSelect, now: Date) {
  if (event.publicRevisionId === null) return null;
  const [revision] = await reader.select({
    startsAt: eventRevisions.startsAt, endsAt: eventRevisions.endsAt, exactEndsAt: eventExactEndsAt,
  }).from(eventRevisions).where(eq(eventRevisions.id, event.publicRevisionId));
  return resolveEventHoldingState(
    { ...revision, endsAtHasSubmillisecond: revision.exactEndsAt !== null }, event.cancelledAt, now,
  ).holdingState;
}

/**
 * API-AE-03。有効な両管理者が pending の申請を承認・却下する。表示した申請の版でだけ確定し、同じ版は一度だけ確定する（SEC-25）。
 *
 * - 自己審査は 403（SEC-05）。過去日付の新規申請（要開催日修正）は、日付修正まで承認・却下とも 409 STATE_CONFLICT（AC-02）。
 * - 公開本体への編集申請は、公開本体が終了・中止していれば 409（API設計書 §9）。ロック待ちの間に開催が終了した場合も、
 *   拒否を返す前に期限同期で pending の編集申請を取り下げる（`withEndedEventSync`）。
 * - 承認は申請版を公開版にし、強制非表示・中止状態は変えない。審査結果を申請者へ同じトランザクションで通知する。
 */
export function decideEventRequest(
  database: Database, actorId: string, requestId: string, input: DecisionInput, request: MutationRequest,
) {
  return withEndedEventSync(database, { requestId }, () => commitMutation(database, {
    actorId, request, body: input,
    authorizeEntry: authorizeAdminEntry(actorId, "any"),
    async resolveUserIds(tx) {
      const target = await reviewTarget(tx, requestId);
      return target ? [target.event.authorId] : [];
    },
    async targets(tx) {
      const [target] = await tx.select({ eventId: eventRequests.eventId }).from(eventRequests)
        .where(eq(eventRequests.id, requestId));
      return target ? [
        { stage: "resource", table: events, idColumn: events.id, ids: [target.eventId] },
        { stage: "application", table: eventRequests, idColumn: eventRequests.id, ids: [requestId] },
      ] : [];
    },
    async authorizeReplay({ tx }, original) {
      await authorizeDecision(tx, actorId, requestId);
      if (original.resource.type !== "event_request" || original.resource.id !== requestId) {
        throw new ApiError("NOT_FOUND");
      }
    },
    async execute(context) {
      const { tx, now } = context;
      const { request: target, event, startsAt } = await authorizeDecision(tx, actorId, requestId);
      assertExpectedVersion(target.version, input.expectedVersion);
      const fitsEvent = (target.requestKind === "new") === (event.publicRevisionId === null);
      if (target.status !== "pending" || !fitsEvent) throw new ApiError("STATE_CONFLICT");
      if (needsDateCorrection(target, startsAt, now)) throw new ApiError("STATE_CONFLICT");
      if (event.publicRevisionId !== null && await publicHoldingState(tx, event, now) !== "scheduled") {
        throw new ApiError("STATE_CONFLICT");
      }

      const state = input.decision === "approve" ? "approved" : "rejected";
      const version = target.version + 1;
      const reason = state === "rejected" ? input.reason : null;
      if (state === "rejected" && reason === null) throw new ApiError("VALIDATION_FAILED");
      await tx.update(eventRequests).set({ status: state, reviewerId: actorId, decidedAt: now, decisionReason: reason, version })
        .where(eq(eventRequests.id, requestId));
      // 申請の状態は本体の詳細（pendingRequest）にも現れるため、却下でも本体の版を増やす（取り下げと同じ）。
      await tx.update(events).set({
        ...(state === "approved" ? { publicRevisionId: target.revisionId, firstPublishedAt: event.firstPublishedAt ?? now } : {}),
        version: event.version + 1,
        updatedAt: now,
      }).where(eq(events.id, event.id));
      await recordNotification(context, {
        recipientId: event.authorId, actorId,
        subject: reason === null
          ? { kind: "event_review_decided", eventRequestId: requestId, decision: "approved" }
          : { kind: "event_review_decided", eventRequestId: requestId, decision: "rejected", publicReason: reason },
        at: now,
      });
      return { status: 200, resource: { type: "event_request", id: requestId }, version, state };
    },
  }));
}

async function authorizeVisibility(tx: AccessReader, actorId: string, eventId: string) {
  const viewer = requireActive(await loadAccessState(tx, actorId));
  const [event] = await tx.select().from(events).where(and(eq(events.id, eventId), managedEventAccess(viewer)));
  if (!event) throw new ApiError("NOT_FOUND");
  requireAdmin(viewer, eventVisibilityScope(event.originKind));
  return event;
}

/**
 * API-AE-06。公開済みイベントの強制非表示・復元。職員主催は学校管理者のみ、在校生・卒業生主催は有効な両管理者（自己主催分も可）。
 * 終了・中止後も操作でき、中止状態・申請状態は変えない（AC-03・SEC-13）。理由は任意で、投稿者へ個別通知しない（AC-04）。
 * 監査ログは理由の有無にかかわらず同じトランザクションで必ず記録する（SEC-23）。
 */
export function changeEventVisibility(
  database: Database, actorId: string, eventId: string, input: VisibilityInput, request: MutationRequest,
) {
  return commitMutation(database, {
    actorId, request, body: input,
    authorizeEntry: authorizeAdminEntry(actorId, "any"),
    async targets() {
      return [{ stage: "resource", table: events, idColumn: events.id, ids: [eventId] }];
    },
    async authorizeReplay({ tx }) {
      await authorizeVisibility(tx, actorId, eventId);
    },
    async execute({ tx, now }) {
      const event = await authorizeVisibility(tx, actorId, eventId);
      assertExpectedVersion(event.version, input.expectedVersion);
      const previous = event.forcedHiddenAt ? "hidden" : "public";
      const state = input.visibility;
      if (previous === state) throw new ApiError("STATE_CONFLICT");
      const version = event.version + 1;
      await tx.update(events).set({ forcedHiddenAt: state === "hidden" ? now : null, updatedAt: now, version })
        .where(eq(events.id, eventId));
      await recordAuditLog(tx, {
        actorId, targetId: eventId, at: now,
        action: state === "hidden" ? "event.hidden" : "event.restored",
        before: { publicationState: previous, version: event.version },
        after: { publicationState: state, version },
        publicReason: input.reason,
      });
      return { status: 200, resource: { type: "event", id: eventId }, version, state };
    },
  });
}
