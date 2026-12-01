import { and, desc, eq, sql } from "drizzle-orm";
import { assertExpectedVersion, commitMutation } from "@/api/mutation";
import { recordReviewRequestNotifications, reviewRequestRecipients } from "@/api/notifications";
import type { MutationRequest } from "@/api/request";
import { ApiError } from "@/api/response";
import { authorizeActiveEntry, loadAccessState, requireActive, requireProfileWritable } from "@/auth/access";
import type { Viewer } from "@/auth/access";
import type { db } from "@/db/client";
import { eventRequests, eventRevisions, events } from "@/db/content-schema";
import {
  assertStartsTodayOrLater, type eventCancellationInput, type EventContentInput, type eventRequestContentInput,
  type eventRequestWithdrawalInput, type reviseEventInput,
} from "./event-input";
import { eventExactEndsAt, resolveEventHoldingState } from "./holding-state";
import { cancelledWithdrawalReason, withdrawRequestsOfEndedEvents } from "./request-expiry";

type Database = Pick<typeof db, "transaction">;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ReviseInput = typeof reviseEventInput._output;

async function activeActor(tx: Transaction, actorId: string): Promise<Viewer> {
  return requireActive(await loadAccessState(tx, actorId));
}

/** 学校職員は即時反映、在校生・卒業生はアプリ管理者を兼ねていても審査に回す（機能要件 EV-01）。 */
function publishesDirectly(viewer: Viewer) {
  return viewer.baseRole === "staff";
}

/** 審査に回る利用者だけ、審査依頼の宛先（現在の管理者）を利用者ロックに含める。 */
async function reviewRecipientsFor(tx: Transaction, actorId: string) {
  const currentViewer = await activeActor(tx, actorId);
  return publishesDirectly(currentViewer) ? [] : reviewRequestRecipients(tx, actorId);
}

function revisionValues(eventId: string, revisionNo: number, content: EventContentInput, now: Date) {
  return {
    eventId,
    revisionNo,
    title: content.title,
    description: content.description,
    startsAt: new Date(content.startsAt),
    endsAt: content.endsAt === null ? null : new Date(content.endsAt),
    format: content.format,
    venue: content.venue,
    participationInfo: content.participationInfo,
    externalUrl: content.externalUrl,
    createdAt: now,
  };
}

async function nextRevisionNo(tx: Transaction, eventId: string): Promise<number> {
  const [last] = await tx.select({ revisionNo: eventRevisions.revisionNo }).from(eventRevisions)
    .where(eq(eventRevisions.eventId, eventId))
    .orderBy(desc(eventRevisions.revisionNo)).limit(1);
  return (last?.revisionNo ?? 0) + 1;
}

async function ensureOwnedEvent(tx: Transaction, actorId: string, eventId: string) {
  const [event] = await tx.select().from(events).where(eq(events.id, eventId));
  if (!event || event.authorId !== actorId) throw new ApiError("NOT_FOUND");
  return event;
}

/** 本人のイベントの申請。他人・存在しない申請は区別せず404。 */
async function ensureOwnedRequest(tx: Transaction, actorId: string, requestId: string) {
  const [request] = await tx.select().from(eventRequests).where(eq(eventRequests.id, requestId));
  if (!request) throw new ApiError("NOT_FOUND");
  return { request, event: await ensureOwnedEvent(tx, actorId, request.eventId) };
}

/**
 * 公開本体の開催状態。未公開の本体は null。一覧・詳細と同じ判定を使い、Date で落ちる終了日時の端数も考慮する。
 * `now` はロック取得後の確定時刻を渡す。
 */
async function publicHoldingState(
  tx: Transaction, event: Pick<typeof events.$inferSelect, "publicRevisionId" | "cancelledAt">, now: Date,
) {
  if (event.publicRevisionId === null) return null;
  const [publicRevision] = await tx.select({
    startsAt: eventRevisions.startsAt,
    endsAt: eventRevisions.endsAt,
    exactEndsAt: eventExactEndsAt,
  }).from(eventRevisions).where(eq(eventRevisions.id, event.publicRevisionId));
  return resolveEventHoldingState(
    { ...publicRevision, endsAtHasSubmillisecond: publicRevision.exactEndsAt !== null }, event.cancelledAt, now,
  ).holdingState;
}

async function hasPendingRequest(tx: Transaction, eventId: string) {
  const [pending] = await tx.select({ id: eventRequests.id }).from(eventRequests).where(and(
    eq(eventRequests.eventId, eventId),
    eq(eventRequests.status, "pending"),
  )).limit(1);
  return pending !== undefined;
}

/**
 * 申請の内容を確定時に確認する。新規申請は開始日が当日（JST）以降、公開本体への申請（編集申請）は
 * 公開本体が終了・中止していないこと（共通認可条件表 §3：申請中修正・再申請でも中止済み本体を再開しない）。
 */
async function assertRequestContentAllowed(
  tx: Transaction,
  event: typeof events.$inferSelect,
  content: EventContentInput,
  now: Date,
) {
  if (event.publicRevisionId === null) {
    assertStartsTodayOrLater(content, now, "content.startsAt");
    return;
  }
  if (await publicHoldingState(tx, event, now) !== "scheduled") throw new ApiError("STATE_CONFLICT");
}

/** 申請の種類が本体の公開状態に合うか。新規申請は未公開の本体、編集申請は公開済みの本体だけ。 */
function requestKindFitsEvent(kind: "new" | "edit", event: Pick<typeof events.$inferSelect, "publicRevisionId">) {
  return kind === "new" ? event.publicRevisionId === null : event.publicRevisionId !== null;
}

/**
 * 入力の日時は Date を経由してミリ秒に丸まる。元の版と同じミリ秒の日時（フォームで変更していない日時）は、
 * 元の版の DB 精度（マイクロ秒）の値を引き継ぎ、内容を変えずに修正・再申請しても日時がずれないようにする。
 */
async function keepUnchangedTimestamps(tx: Transaction, revisionId: string, sourceRevisionId: string) {
  await tx.execute(sql`
    UPDATE event_revisions AS revision SET
      starts_at = CASE WHEN date_trunc('milliseconds', source.starts_at) = revision.starts_at
        THEN source.starts_at ELSE revision.starts_at END,
      ends_at = CASE WHEN date_trunc('milliseconds', source.ends_at) = revision.ends_at
        THEN source.ends_at ELSE revision.ends_at END
    FROM event_revisions AS source
    WHERE revision.id = ${revisionId} AND source.id = ${sourceRevisionId}`);
}

/**
 * 申請への操作のロック対象。共通のロック順に従い、本体を先に、申請を後にロックする。再送時は保存結果の申請を使う。
 * 本人のイベントの申請だけを対象にし、他人の申請はロックを待たずに存在しない申請と同じ404にする。
 */
function requestTargets(actorId: string, requestId: string) {
  return async (tx: Transaction, replayResource: { type: string; id: string } | null) => {
    const id = replayResource?.type === "event_request" ? replayResource.id : requestId;
    const [request] = await tx.select({ eventId: eventRequests.eventId }).from(eventRequests)
      .innerJoin(events, eq(events.id, eventRequests.eventId))
      .where(and(eq(eventRequests.id, id), eq(events.authorId, actorId)));
    return request ? [
      { stage: "resource" as const, table: events, idColumn: events.id, ids: [request.eventId] },
      { stage: "application" as const, table: eventRequests, idColumn: eventRequests.id, ids: [id] },
    ] : [];
  };
}

/**
 * 確定済み操作の再送で結果を返してよいか。イベントには本人削除がないため、現在も本人の対象であることを確認する。
 * 申請の再送では保存結果が申請なので、申請のイベントから所有者を確認する。
 */
async function authorizeEventReplay(tx: Transaction, actorId: string, resource: { type: string; id: string }) {
  let eventId = resource.id;
  if (resource.type === "event_request") {
    const [request] = await tx.select({ eventId: eventRequests.eventId }).from(eventRequests)
      .where(eq(eventRequests.id, resource.id));
    if (!request) throw new ApiError("NOT_FOUND");
    eventId = request.eventId;
  }
  await ensureOwnedEvent(tx, actorId, eventId);
}

async function notifyReviewers(
  tx: Transaction,
  requireLockedUsers: (...ids: string[]) => void,
  applicantId: string,
  requestId: string,
  now: Date,
) {
  await recordReviewRequestNotifications({ tx, requireLockedUsers }, {
    applicantId,
    subject: { kind: "event_review_requested", eventRequestId: requestId },
    at: now,
  });
}

/**
 * API-EV-02。全所属・プロフィール公開中の本人が作成する。学校職員は公開版として即時公開し、
 * 在校生・卒業生は新規申請（pending）を作成して審査依頼を通知する。開始日は確定時のDB時刻で当日（JST）以降を確認する。
 */
export async function createEvent(
  database: Database,
  viewer: Viewer,
  content: EventContentInput,
  request: MutationRequest,
) {
  return commitMutation(database, {
    actorId: viewer.userId,
    request,
    body: content,
    resolveUserIds: (tx) => reviewRecipientsFor(tx, viewer.userId),
    authorizeEntry: authorizeActiveEntry(viewer.userId, { profileWritable: true }),
    async targets() {
      return [];
    },
    async authorizeReplay({ tx }, original) {
      await authorizeEventReplay(tx, viewer.userId, original.resource);
    },
    async execute({ tx, now, requireLockedUsers }) {
      const currentViewer = await activeActor(tx, viewer.userId);
      requireProfileWritable(currentViewer);
      assertStartsTodayOrLater(content, now);
      const direct = publishesDirectly(currentViewer);
      const [event] = await tx.insert(events).values({
        authorId: viewer.userId,
        originKind: currentViewer.baseRole,
        version: 1,
        createdAt: now,
        updatedAt: now,
      }).returning({ id: events.id });
      const [revision] = await tx.insert(eventRevisions).values(revisionValues(event.id, 1, content, now))
        .returning({ id: eventRevisions.id });

      if (direct) {
        await tx.update(events).set({ publicRevisionId: revision.id, firstPublishedAt: now })
          .where(eq(events.id, event.id));
        return { status: 201, resource: { type: "event", id: event.id }, version: 1, state: "public" };
      }

      const [reviewRequest] = await tx.insert(eventRequests).values({
        eventId: event.id,
        revisionId: revision.id,
        requestKind: "new",
        status: "pending",
        submittedAt: now,
        version: 1,
      }).returning({ id: eventRequests.id });
      await notifyReviewers(tx, requireLockedUsers, viewer.userId, reviewRequest.id, now);
      return { status: 201, resource: { type: "event_request", id: reviewRequest.id }, version: 1, state: "pending" };
    },
  });
}

/**
 * API-EV-04。本人・プロフィール公開中・公開済み・未終了・未中止・別の pending なしのイベントの公開後編集。
 * 学校職員は公開版を切り替え（強制非表示は解除しない）、在校生・卒業生は編集申請を作成して旧公開版を維持する。
 * 公開済みの編集では開始日が過去でもよく、確定時のDB時刻が公開版の有効終了時刻より前であることを確認する。
 */
export async function reviseEvent(
  database: Database,
  viewer: Viewer,
  eventId: string,
  input: ReviseInput,
  request: MutationRequest,
) {
  await withdrawRequestsOfEndedEvents(database, { authorId: viewer.userId });
  return commitMutation(database, {
    actorId: viewer.userId,
    request,
    body: input,
    resolveUserIds: (tx) => reviewRecipientsFor(tx, viewer.userId),
    authorizeEntry: authorizeActiveEntry(viewer.userId, { profileWritable: true }),
    async targets() {
      // 再送の照合はパスを含むため、再送時も対象はパスのイベントと同じ。
      return [{ stage: "resource", table: events, idColumn: events.id, ids: [eventId] }];
    },
    async authorizeReplay({ tx }, original) {
      await authorizeEventReplay(tx, viewer.userId, original.resource);
    },
    async execute({ tx, now, requireLockedUsers }) {
      const currentViewer = await activeActor(tx, viewer.userId);
      requireProfileWritable(currentViewer);
      const event = await ensureOwnedEvent(tx, viewer.userId, eventId);
      if (event.publicRevisionId === null) throw new ApiError("NOT_FOUND");
      assertExpectedVersion(event.version, input.expectedVersion);

      if (await publicHoldingState(tx, event, now) !== "scheduled") throw new ApiError("STATE_CONFLICT");
      if (await hasPendingRequest(tx, eventId)) throw new ApiError("STATE_CONFLICT");

      const revisionNo = await nextRevisionNo(tx, eventId);
      const [revision] = await tx.insert(eventRevisions).values(revisionValues(eventId, revisionNo, input.content, now))
        .returning({ id: eventRevisions.id });
      const nextVersion = event.version + 1;

      if (publishesDirectly(currentViewer)) {
        await tx.update(events).set({ publicRevisionId: revision.id, version: nextVersion, updatedAt: now })
          .where(eq(events.id, eventId));
        return {
          status: 200,
          resource: { type: "event", id: eventId },
          version: nextVersion,
          state: event.forcedHiddenAt ? "hidden" : "public",
        };
      }

      const [reviewRequest] = await tx.insert(eventRequests).values({
        eventId,
        revisionId: revision.id,
        requestKind: "edit",
        status: "pending",
        submittedAt: now,
        version: 1,
      }).returning({ id: eventRequests.id });
      await tx.update(events).set({ version: nextVersion, updatedAt: now }).where(eq(events.id, eventId));
      await notifyReviewers(tx, requireLockedUsers, viewer.userId, reviewRequest.id, now);
      return { status: 200, resource: { type: "event_request", id: reviewRequest.id }, version: 1, state: "pending" };
    },
  });
}

type RequestContentInput = typeof eventRequestContentInput._output;
type WithdrawalInput = typeof eventRequestWithdrawalInput._output;

/**
 * API-EV-09。本人・プロフィール公開中・pending の申請を新しい不変版へ差し替える（申請中修正）。
 * 初回の受付日時（submitted_at）を維持し、申請の版を増やすため、旧版での審査は競合になる。
 * 申請中修正は審査依頼の通知を追加しない（機能要件 NO-10・NT-04 の通知対象は新規申請・再申請）。
 */
export async function modifyEventRequest(
  database: Database,
  viewer: Viewer,
  requestId: string,
  input: RequestContentInput,
  request: MutationRequest,
) {
  await withdrawRequestsOfEndedEvents(database, { authorId: viewer.userId });
  return commitMutation(database, {
    actorId: viewer.userId,
    request,
    body: input,
    authorizeEntry: authorizeActiveEntry(viewer.userId, { profileWritable: true }),
    targets: requestTargets(viewer.userId, requestId),
    async authorizeReplay({ tx }, original) {
      await authorizeEventReplay(tx, viewer.userId, original.resource);
    },
    async execute({ tx, now }) {
      requireProfileWritable(await activeActor(tx, viewer.userId));
      const { request: target, event } = await ensureOwnedRequest(tx, viewer.userId, requestId);
      assertExpectedVersion(target.version, input.expectedVersion);
      if (target.status !== "pending") throw new ApiError("STATE_CONFLICT");
      await assertRequestContentAllowed(tx, event, input.content, now);

      const revisionNo = await nextRevisionNo(tx, event.id);
      const [revision] = await tx.insert(eventRevisions).values(revisionValues(event.id, revisionNo, input.content, now))
        .returning({ id: eventRevisions.id });
      await keepUnchangedTimestamps(tx, revision.id, target.revisionId);
      const version = target.version + 1;
      await tx.update(eventRequests).set({ revisionId: revision.id, version }).where(eq(eventRequests.id, requestId));
      await tx.update(events).set({ version: event.version + 1, updatedAt: now }).where(eq(events.id, event.id));
      return { status: 200, resource: { type: "event_request", id: requestId }, version, state: "pending" };
    },
  });
}

/**
 * API-EV-10。本人・プロフィール公開中・pending の申請を取り下げる。取り下げた申請は履歴で閲覧専用とし、再開できない。
 * 取り下げは追加の通知を生成しない（機能要件 EV-20）。
 */
export async function withdrawEventRequest(
  database: Database,
  viewer: Viewer,
  requestId: string,
  input: WithdrawalInput,
  request: MutationRequest,
) {
  await withdrawRequestsOfEndedEvents(database, { authorId: viewer.userId });
  return commitMutation(database, {
    actorId: viewer.userId,
    request,
    body: input,
    authorizeEntry: authorizeActiveEntry(viewer.userId, { profileWritable: true }),
    targets: requestTargets(viewer.userId, requestId),
    async authorizeReplay({ tx }, original) {
      await authorizeEventReplay(tx, viewer.userId, original.resource);
    },
    async execute({ tx, now }) {
      requireProfileWritable(await activeActor(tx, viewer.userId));
      const { request: target, event } = await ensureOwnedRequest(tx, viewer.userId, requestId);
      assertExpectedVersion(target.version, input.expectedVersion);
      if (target.status !== "pending") throw new ApiError("STATE_CONFLICT");
      // 終了・中止した本体の編集申請は自動取り下げの対象で、本人の取り下げとしては確定しない。
      if (event.publicRevisionId !== null && await publicHoldingState(tx, event, now) !== "scheduled") {
        throw new ApiError("STATE_CONFLICT");
      }
      const version = target.version + 1;
      await tx.update(eventRequests).set({ status: "withdrawn", version }).where(eq(eventRequests.id, requestId));
      await tx.update(events).set({ version: event.version + 1, updatedAt: now }).where(eq(events.id, event.id));
      return { status: 200, resource: { type: "event_request", id: requestId }, version, state: "withdrawn" };
    },
  });
}

/**
 * API-EV-11。本人・プロフィール公開中の却下済み申請から新しい申請を作る（却下後の再申請）。
 * 別の pending がなく、公開本体があれば未終了・未中止であること（API設計書 §9）。最新の申請に限らず、履歴の却下済み申請から再申請できる。
 * 新しい受付日時を採用し、旧却下履歴は保持する。公開後の再申請では現在の公開版を維持する。
 * 申請の種類は元の申請を引き継ぐため、公開済みになった本体の過去の新規申請からは再申請できない（新規申請は未公開の本体だけ）。
 */
export async function resubmitEventRequest(
  database: Database,
  viewer: Viewer,
  requestId: string,
  input: RequestContentInput,
  request: MutationRequest,
) {
  await withdrawRequestsOfEndedEvents(database, { authorId: viewer.userId });
  return commitMutation(database, {
    actorId: viewer.userId,
    request,
    body: input,
    resolveUserIds: (tx) => reviewRequestRecipients(tx, viewer.userId),
    authorizeEntry: authorizeActiveEntry(viewer.userId, { profileWritable: true }),
    targets: requestTargets(viewer.userId, requestId),
    async authorizeReplay({ tx }, original) {
      await authorizeEventReplay(tx, viewer.userId, original.resource);
    },
    async execute({ tx, now, requireLockedUsers }) {
      requireProfileWritable(await activeActor(tx, viewer.userId));
      const { request: rejected, event } = await ensureOwnedRequest(tx, viewer.userId, requestId);
      assertExpectedVersion(rejected.version, input.expectedVersion);
      if (rejected.status !== "rejected" || !requestKindFitsEvent(rejected.requestKind, event)) {
        throw new ApiError("STATE_CONFLICT");
      }
      if (await hasPendingRequest(tx, event.id)) throw new ApiError("STATE_CONFLICT");
      await assertRequestContentAllowed(tx, event, input.content, now);

      const revisionNo = await nextRevisionNo(tx, event.id);
      const [revision] = await tx.insert(eventRevisions).values(revisionValues(event.id, revisionNo, input.content, now))
        .returning({ id: eventRevisions.id });
      await keepUnchangedTimestamps(tx, revision.id, rejected.revisionId);
      const [newRequest] = await tx.insert(eventRequests).values({
        eventId: event.id,
        revisionId: revision.id,
        requestKind: rejected.requestKind,
        status: "pending",
        submittedAt: now,
        version: 1,
      }).returning({ id: eventRequests.id });
      await tx.update(events).set({ version: event.version + 1, updatedAt: now }).where(eq(events.id, event.id));
      await notifyReviewers(tx, requireLockedUsers, viewer.userId, newRequest.id, now);
      return { status: 201, resource: { type: "event_request", id: newRequest.id }, version: 1, state: "pending" };
    },
  });
}

type CancellationInput = typeof eventCancellationInput._output;

/**
 * API-EV-12。本人・プロフィール公開中・公開済み・未終了・未中止のイベントを、最終確認のうえ中止する。
 * 強制非表示中も終了前なら中止でき、強制非表示は解除しない（SEC-11）。中止理由は任意で、確定後の中止状態・理由は変更できない。
 * 同じトランザクションで pending の編集申請を自動取り下げする（共通認可条件表 §3）。中止・取り下げは通知しない（DB・ER設計書 §5）。
 */
export async function cancelEvent(
  database: Database,
  viewer: Viewer,
  eventId: string,
  input: CancellationInput,
  request: MutationRequest,
) {
  await withdrawRequestsOfEndedEvents(database, { authorId: viewer.userId });
  return commitMutation(database, {
    actorId: viewer.userId,
    request,
    body: input,
    authorizeEntry: authorizeActiveEntry(viewer.userId, { profileWritable: true }),
    async targets(tx) {
      // 本人のイベントだけをロックし、他人のイベントはロックを待たずに存在しないイベントと同じ404にする。
      // 再送の照合はパスを含むため、再送時も対象はパスのイベントと同じ。
      const [owned] = await tx.select({ id: events.id }).from(events)
        .where(and(eq(events.id, eventId), eq(events.authorId, viewer.userId)));
      if (!owned) return [];
      const pending = await tx.select({ id: eventRequests.id }).from(eventRequests)
        .where(and(eq(eventRequests.eventId, eventId), eq(eventRequests.status, "pending")));
      return [
        { stage: "resource", table: events, idColumn: events.id, ids: [eventId] },
        { stage: "application", table: eventRequests, idColumn: eventRequests.id, ids: pending.map(({ id }) => id) },
      ];
    },
    async authorizeReplay({ tx }, original) {
      await authorizeEventReplay(tx, viewer.userId, original.resource);
    },
    async execute({ tx, now }) {
      requireProfileWritable(await activeActor(tx, viewer.userId));
      const event = await ensureOwnedEvent(tx, viewer.userId, eventId);
      if (event.publicRevisionId === null) throw new ApiError("NOT_FOUND");
      assertExpectedVersion(event.version, input.expectedVersion);
      if (await publicHoldingState(tx, event, now) !== "scheduled") throw new ApiError("STATE_CONFLICT");

      const version = event.version + 1;
      await tx.update(events).set({
        cancelledAt: now,
        cancellationReason: input.reason,
        version,
        updatedAt: now,
      }).where(eq(events.id, eventId));
      await tx.update(eventRequests).set({
        status: "withdrawn",
        version: sql`${eventRequests.version} + 1`,
        withdrawalReason: cancelledWithdrawalReason,
      }).where(and(
        eq(eventRequests.eventId, eventId),
        eq(eventRequests.status, "pending"),
        eq(eventRequests.requestKind, "edit"),
      ));
      return { status: 200, resource: { type: "event", id: eventId }, version, state: "cancelled" };
    },
  });
}
