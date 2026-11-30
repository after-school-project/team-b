import { and, desc, eq } from "drizzle-orm";
import { assertExpectedVersion, commitMutation } from "@/api/mutation";
import { recordReviewRequestNotifications, reviewRequestRecipients } from "@/api/notifications";
import type { MutationRequest } from "@/api/request";
import { ApiError } from "@/api/response";
import { authorizeActiveEntry, loadAccessState, requireActive, requireProfileWritable } from "@/auth/access";
import type { Viewer } from "@/auth/access";
import type { db } from "@/db/client";
import { eventRequests, eventRevisions, events } from "@/db/content-schema";
import { assertStartsTodayOrLater, type EventContentInput, type reviseEventInput } from "./event-input";
import { eventExactEndsAt, resolveEventHoldingState } from "./holding-state";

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

      const [publicRevision] = await tx.select({
        startsAt: eventRevisions.startsAt,
        endsAt: eventRevisions.endsAt,
        exactEndsAt: eventExactEndsAt,
      }).from(eventRevisions).where(eq(eventRevisions.id, event.publicRevisionId));
      // 一覧・詳細と同じ判定を使い、Date で落ちる終了日時の端数も考慮する。
      const { holdingState } = resolveEventHoldingState(
        { ...publicRevision, endsAtHasSubmillisecond: publicRevision.exactEndsAt !== null }, event.cancelledAt, now,
      );
      if (holdingState !== "scheduled") throw new ApiError("STATE_CONFLICT");
      const [pending] = await tx.select({ id: eventRequests.id }).from(eventRequests).where(and(
        eq(eventRequests.eventId, eventId),
        eq(eventRequests.status, "pending"),
      )).limit(1);
      if (pending) throw new ApiError("STATE_CONFLICT");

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
