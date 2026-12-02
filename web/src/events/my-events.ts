import { and, asc, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { createCursorCodec, cursorTimestamp, parseListQuery, queryListPage } from "@/api/pagination";
import { uuid } from "@/api/request";
import { ApiError, type PageInfo } from "@/api/response";
import type { AccessReader, Viewer } from "@/auth/access";
import { noCapabilities, type CapabilitySet } from "@/auth/capabilities";
import { eventRequests, eventRevisions, events } from "@/db/content-schema";
import { profileRevisions, profiles } from "@/db/schema";
import type { PublicAuthor, RequestSummary } from "@/notices/notices";
import { eventContentView, type EventContent } from "./event-detail";
import {
  eventExactEndsAt, eventHoldingStateSql, jstDayNumber, resolveEventHoldingState, type HoldingState,
} from "./holding-state";

type EventRow = typeof events.$inferSelect;
type EventRequestRow = typeof eventRequests.$inferSelect;
type PublicationState = "unpublished" | "public" | "hidden";

export type ManagedEventListItem = {
  id: string;
  version: number;
  title: string;
  startsAt: string;
  effectiveEndsAt: string;
  originKind: EventRow["originKind"];
  publicationState: PublicationState;
  holdingState: HoldingState | null;
  pendingRequest: RequestSummary | null;
  latestRequestStatus: RequestSummary["status"] | null;
  createdAt: string;
  updatedAt: string;
  capabilities: CapabilitySet;
};

/** イベントの ManagedContent（API設計書 §5）。お知らせの削除はイベントにないため、削除関連の項目は常に null。 */
export type ManagedEvent = {
  id: string;
  version: number;
  originKind: EventRow["originKind"];
  author: PublicAuthor;
  publicationState: PublicationState;
  publicContent: EventContent | null;
  pendingRequest: RequestSummary | null;
  deletedContent: null;
  deletedAt: null;
  retentionExpiresAt: null;
  holdingState: HoldingState | null;
  /** 中止理由。中止済みで理由があるときだけ値を持つ（API設計書 §5 の ManagedContent にイベント用に追加）。 */
  cancellationReason: string | null;
  capabilities: CapabilitySet;
};

export type EventReviewRequest = RequestSummary & {
  content: EventContent;
  applicant: PublicAuthor;
  decisionReason: string | null;
  withdrawalReason: string | null;
  capabilities: CapabilitySet;
};

export const myEventStates = ["all", "pending", "rejected", "withdrawn", "scheduled", "ended", "cancelled"] as const;
export type MyEventState = (typeof myEventStates)[number];

export function parseMyEventQuery(url: URL) {
  return parseListQuery(url, {
    state: z.enum(myEventStates).default("all"),
    sort: z.enum(["created_desc", "starts_asc"]).default("created_desc"),
  });
}

export function parseEventRequestQuery(url: URL) {
  return parseListQuery(url, {});
}

const cursorPosition = z.tuple([z.string(), uuid]);

/** 本体の最新の申請（受付日時の新しい順、同時刻はIDの大きい順）の列。 */
function latestRequest(column: "revision_id" | "status") {
  return sql`(
    SELECT request.${sql.identifier(column)} FROM event_requests AS request
    WHERE request.event_id = ${events.id}
    ORDER BY request.submitted_at DESC, request.id DESC
    LIMIT 1
  )`;
}

/**
 * 表示元の版。公開済みの本体は公開版、未公開の本体は最新の申請版（API設計書 §9）。
 * 申請版の受付日時を維持する申請中修正でも、最新の申請が指す版を使う。
 */
const displayRevision = and(
  eq(eventRevisions.eventId, events.id),
  sql`${eventRevisions.id} = coalesce(${events.publicRevisionId}, ${latestRequest("revision_id")})`,
);

export function publicationState(event: Pick<EventRow, "publicRevisionId" | "forcedHiddenAt">): PublicationState {
  if (event.publicRevisionId === null) return "unpublished";
  return event.forcedHiddenAt ? "hidden" : "public";
}

/**
 * 要開催日修正（API設計書 §5・§12）。審査待ちの新規申請で、申請版の開始日（JST）が基準時刻の日付より前のときだけ true。
 * 管理者はこの間、承認・却下できない。
 */
export function needsDateCorrection(
  request: Pick<EventRequestRow, "requestKind" | "status">, startsAt: Date, referenceTime: Date,
) {
  return request.requestKind === "new" && request.status === "pending" &&
    jstDayNumber(startsAt) < jstDayNumber(referenceTime);
}

type RequestWithStart = { request: EventRequestRow; startsAt: Date };

export function eventRequestSummary({ request, startsAt }: RequestWithStart, referenceTime: Date): RequestSummary {
  return {
    id: request.id,
    resourceId: request.eventId,
    kind: request.requestKind,
    status: request.status,
    submittedAt: request.submittedAt.toISOString(),
    decidedAt: request.decidedAt?.toISOString() ?? null,
    version: request.version,
    needsDateCorrection: needsDateCorrection(request, startsAt, referenceTime),
  };
}

export type RequestSet = {
  latest: RequestWithStart | null;
  pending: RequestWithStart | null;
  /** 却下済みの申請がある申請の種類。 */
  rejectedKinds: Set<EventRequestRow["requestKind"]>;
};

export const emptyRequestSet = (): RequestSet => ({ latest: null, pending: null, rejectedKinds: new Set() });

export async function requestsForEvents(reader: AccessReader, eventIds: string[]) {
  const byEvent = new Map<string, RequestSet>();
  if (!eventIds.length) return byEvent;
  const rows = await reader.select({ request: eventRequests, startsAt: eventRevisions.startsAt })
    .from(eventRequests)
    .innerJoin(eventRevisions, eq(eventRevisions.id, eventRequests.revisionId))
    .where(inArray(eventRequests.eventId, eventIds))
    .orderBy(desc(eventRequests.submittedAt), desc(eventRequests.id));
  for (const row of rows) {
    const current = byEvent.get(row.request.eventId) ?? emptyRequestSet();
    current.latest ??= row;
    if (row.request.status === "pending") current.pending = row;
    if (row.request.status === "rejected") current.rejectedKinds.add(row.request.requestKind);
    byEvent.set(row.request.eventId, current);
  }
  return byEvent;
}

/** 申請の内容を変えられる本体か。未公開（新規申請）か、公開本体が終了・中止していないこと（共通認可条件表 §3）。 */
function acceptsRequestContent(event: Pick<EventRow, "publicRevisionId">, holdingState: HoldingState | null) {
  return event.publicRevisionId === null || holdingState === "scheduled";
}

/** 本体の公開状態に合う申請の種類。新規申請は未公開の本体、編集申請は公開済みの本体だけ（API-EV-11 と同じ）。 */
function fittingRequestKind(event: Pick<EventRow, "publicRevisionId">): EventRequestRow["requestKind"] {
  return event.publicRevisionId === null ? "new" : "edit";
}

/**
 * 本人向けの本体の操作可否。canEdit は公開後編集（API-EV-04）、canWithdraw は pending 申請の取り下げ（API-EV-10）、
 * canResubmit は再申請できる却下済み申請があること（API-EV-11）、canCancel は中止（API-EV-12）。
 * 終了・中止した本体の pending 編集申請は自動取り下げの対象のため、本人の取り下げは false にする。
 * 実行時はAPIで再認可する。
 */
function capabilitiesFor(
  viewer: Viewer,
  event: Pick<EventRow, "publicRevisionId">,
  holdingState: HoldingState | null,
  { pending, rejectedKinds }: RequestSet,
): CapabilitySet {
  const writable = viewer.profileState === "public";
  return {
    ...noCapabilities,
    canEdit: writable && event.publicRevisionId !== null && holdingState === "scheduled" && pending === null,
    canWithdraw: writable && pending !== null && acceptsRequestContent(event, holdingState),
    canResubmit: writable && pending === null && rejectedKinds.has(fittingRequestKind(event)) &&
      acceptsRequestContent(event, holdingState),
    canCancel: writable && event.publicRevisionId !== null && holdingState === "scheduled",
  };
}

/**
 * 申請の操作可否。canEdit は申請中修正（API-EV-09）、canWithdraw は取り下げ（API-EV-10）、
 * canResubmit は却下済み申請からの再申請（API-EV-11、最新の申請に限らない）。取り下げ済み・承認済みはすべて false。
 */
function requestCapabilitiesFor(
  viewer: Viewer,
  request: Pick<EventRequestRow, "status" | "requestKind">,
  event: Pick<EventRow, "publicRevisionId">,
  holdingState: HoldingState | null,
  { pending }: RequestSet,
): CapabilitySet {
  const writable = viewer.profileState === "public";
  const contentAllowed = acceptsRequestContent(event, holdingState);
  return {
    ...noCapabilities,
    canEdit: writable && request.status === "pending" && contentAllowed,
    canWithdraw: writable && request.status === "pending" && contentAllowed,
    canResubmit: writable && request.status === "rejected" && request.requestKind === fittingRequestKind(event) &&
      pending === null && contentAllowed,
  };
}

/** 公開本体の開催状態。未公開の本体は null。 */
async function publicHoldingState(
  reader: AccessReader, event: Pick<EventRow, "publicRevisionId" | "cancelledAt">, referenceTime: Date,
) {
  if (event.publicRevisionId === null) return null;
  const [revision] = await reader.select({
    startsAt: eventRevisions.startsAt, endsAt: eventRevisions.endsAt, exactEndsAt: eventExactEndsAt,
  }).from(eventRevisions).where(eq(eventRevisions.id, event.publicRevisionId));
  if (!revision) throw new ApiError("NOT_FOUND");
  return resolveEventHoldingState(
    { ...revision, endsAtHasSubmillisecond: revision.exactEndsAt !== null }, event.cancelledAt, referenceTime,
  ).holdingState;
}

function hasPendingRequest() {
  return sql`EXISTS (
    SELECT 1 FROM event_requests AS request
    WHERE request.event_id = ${events.id} AND request.status = 'pending'
  )`;
}

function stateCondition(state: MyEventState, referenceTime: Date) {
  switch (state) {
    case "all":
      return undefined;
    case "pending":
      return hasPendingRequest();
    case "rejected":
    case "withdrawn":
      // 申請状態は最新の申請で判定し、過去の履歴だけの一致では列挙しない。
      return sql`${latestRequest("status")} = ${state}`;
    case "scheduled":
    case "ended":
    case "cancelled":
      // 開催状態は公開本体だけが持つ。表示元の版は公開済みなら公開版。
      return and(isNotNull(events.publicRevisionId), eq(eventHoldingStateSql(referenceTime), state));
  }
}

/**
 * API-EV-05。本人のイベントだけを、本体1件につき1行で返す。行と件数は同一スナップショットで取得する。
 * タイトル・日時は表示元の版（公開版、未公開なら最新の申請版）から、開催状態は公開本体だけ判定する。
 */
export async function searchMyEvents(
  reader: AccessReader,
  viewer: Viewer,
  query: ReturnType<typeof parseMyEventQuery>,
  referenceTime: Date,
): Promise<{ data: { items: ManagedEventListItem[] }; page: PageInfo }> {
  const { state, sort, limit, cursor } = query;
  const codec = createCursorCodec({ actorId: viewer.userId, list: "me/events", filters: { state }, sort }, cursorPosition);
  const last = codec.decode(cursor);
  const byStart = sort === "starts_asc";
  const timestamp = byStart ? eventRevisions.startsAt : events.createdAt;
  const order = byStart ? asc : desc;

  const { data: { items: rows }, page } = await queryListPage({
    authorized: eq(events.authorId, viewer.userId),
    filters: stateCondition(state, referenceTime),
    after: last
      ? sql`(${timestamp}, ${events.id}) ${byStart ? sql`>` : sql`<`} (${last[0]}::timestamptz, ${last[1]}::uuid)`
      : undefined,
    limit,
    rows: (where, take) => reader.select({
      event: events,
      title: eventRevisions.title,
      startsAt: eventRevisions.startsAt,
      endsAt: eventRevisions.endsAt,
      exactEndsAt: eventExactEndsAt,
      cursorAt: cursorTimestamp(timestamp),
    }).from(events).innerJoin(eventRevisions, displayRevision)
      .where(where).orderBy(order(timestamp), order(events.id)).limit(take),
    count: async (where) => {
      const [{ total }] = await reader.select({ total: count() }).from(events)
        .innerJoin(eventRevisions, displayRevision).where(where);
      return total;
    },
    cursorFor: (row) => codec.encode([row.cursorAt, row.event.id]),
    toItem: (row) => row,
  });

  const requests = await requestsForEvents(reader, rows.map((row) => row.event.id));
  const items = rows.map(({ event, ...revision }): ManagedEventListItem => {
    const requestSet = requests.get(event.id) ?? emptyRequestSet();
    const { latest, pending } = requestSet;
    const resolved = resolveEventHoldingState(
      { ...revision, endsAtHasSubmillisecond: revision.exactEndsAt !== null }, event.cancelledAt, referenceTime,
    );
    const holdingState = event.publicRevisionId === null ? null : resolved.holdingState;
    return {
      id: event.id,
      version: event.version,
      title: revision.title,
      startsAt: revision.startsAt.toISOString(),
      effectiveEndsAt: revision.exactEndsAt ?? resolved.effectiveEndsAt.toISOString(),
      originKind: event.originKind,
      publicationState: publicationState(event),
      holdingState,
      pendingRequest: pending ? eventRequestSummary(pending, referenceTime) : null,
      latestRequestStatus: latest?.request.status ?? null,
      createdAt: event.createdAt.toISOString(),
      updatedAt: event.updatedAt.toISOString(),
      capabilities: capabilitiesFor(viewer, event, holdingState, requestSet),
    };
  });
  return { data: { items }, page };
}

async function ownedEvent(reader: AccessReader, viewer: Viewer, eventId: string) {
  const [row] = await reader.select({ event: events, authorName: profileRevisions.displayName }).from(events)
    .innerJoin(profiles, eq(profiles.userId, events.authorId))
    .innerJoin(profileRevisions, eq(profileRevisions.id, profiles.currentRevisionId))
    .where(and(eq(events.id, eventId), eq(events.authorId, viewer.userId)));
  if (!row) throw new ApiError("NOT_FOUND");
  return row;
}

/**
 * API-EV-06。本人のイベントだけを返し、強制非表示中も本人には返す。他人・存在しないIDは区別せず404。
 * publicContent はお知らせ（API-NO-07）と同じく、公開済みなら公開版、未公開なら最新の申請版とする。
 * 本体・版・申請を複数の文で読むため、版番号と本文を一致させるには repeatable read のトランザクション内で呼び出す。
 */
export async function loadMyEvent(
  reader: AccessReader, viewer: Viewer, eventId: string, referenceTime: Date,
): Promise<ManagedEvent> {
  const { event, authorName } = await ownedEvent(reader, viewer, eventId);
  const [revision] = await reader.select({ revision: eventRevisions, exactEndsAt: eventExactEndsAt })
    .from(events).innerJoin(eventRevisions, displayRevision).where(eq(events.id, eventId));
  if (!revision) throw new ApiError("NOT_FOUND");
  const requestSet = (await requestsForEvents(reader, [eventId])).get(eventId) ?? emptyRequestSet();
  const { pending } = requestSet;
  const holdingState = event.publicRevisionId === null ? null : resolveEventHoldingState(
    { ...revision.revision, endsAtHasSubmillisecond: revision.exactEndsAt !== null }, event.cancelledAt, referenceTime,
  ).holdingState;
  return {
    id: event.id,
    version: event.version,
    originKind: event.originKind,
    // 本人だけが取得するため、プロフィールの公開状態にかかわらず本人の表示名を返す（API-NO-07 と同じ）。
    author: { userId: event.authorId, displayName: authorName },
    publicationState: publicationState(event),
    publicContent: eventContentView(revision.revision, revision.exactEndsAt),
    pendingRequest: pending ? eventRequestSummary(pending, referenceTime) : null,
    deletedContent: null,
    deletedAt: null,
    retentionExpiresAt: null,
    holdingState,
    cancellationReason: holdingState === "cancelled" ? event.cancellationReason : null,
    capabilities: capabilitiesFor(viewer, event, holdingState, requestSet),
  };
}

/** API-EV-07。本人のイベントの申請履歴を、取り下げ済みも含めて受付日時の新しい順に返す。 */
export async function listMyEventRequests(
  reader: AccessReader,
  viewer: Viewer,
  eventId: string,
  query: ReturnType<typeof parseEventRequestQuery>,
  referenceTime: Date,
) {
  await ownedEvent(reader, viewer, eventId);
  const { limit, cursor } = query;
  const codec = createCursorCodec({
    actorId: viewer.userId, list: `me/events/${eventId}/requests`, filters: {}, sort: "submittedAt:desc,id:desc",
  }, cursorPosition);
  const last = codec.decode(cursor);
  return queryListPage({
    authorized: and(eq(events.authorId, viewer.userId), eq(eventRequests.eventId, eventId))!,
    filters: undefined,
    after: last
      ? sql`(${eventRequests.submittedAt}, ${eventRequests.id}) < (${last[0]}::timestamptz, ${last[1]}::uuid)`
      : undefined,
    limit,
    rows: (where, take) => reader.select({
      request: eventRequests,
      startsAt: eventRevisions.startsAt,
      cursorAt: cursorTimestamp(eventRequests.submittedAt),
    }).from(eventRequests)
      .innerJoin(events, eq(events.id, eventRequests.eventId))
      .innerJoin(eventRevisions, eq(eventRevisions.id, eventRequests.revisionId))
      .where(where).orderBy(desc(eventRequests.submittedAt), desc(eventRequests.id)).limit(take),
    count: async (where) => {
      const [{ total }] = await reader.select({ total: count() }).from(eventRequests)
        .innerJoin(events, eq(events.id, eventRequests.eventId)).where(where);
      return total;
    },
    cursorFor: (row) => codec.encode([row.cursorAt, row.request.id]),
    toItem: (row) => eventRequestSummary(row, referenceTime),
  });
}

/**
 * API-EV-08。本人のイベントの申請だけを返し、他人・存在しないIDは区別せず404。
 * 操作可否は申請中修正・取り下げ・再申請（API-EV-09〜11）。取り下げ済みは閲覧専用（再開・コピー不可）。
 * 申請・本体・最新申請を複数の文で読むため、repeatable read のトランザクション内で呼び出す。
 */
export async function loadMyEventRequest(
  reader: AccessReader, viewer: Viewer, requestId: string, referenceTime: Date,
): Promise<EventReviewRequest> {
  const [row] = await reader.select({
    request: eventRequests,
    revision: eventRevisions,
    exactEndsAt: eventExactEndsAt,
    event: events,
    authorName: profileRevisions.displayName,
  }).from(eventRequests)
    .innerJoin(events, eq(events.id, eventRequests.eventId))
    .innerJoin(eventRevisions, eq(eventRevisions.id, eventRequests.revisionId))
    .innerJoin(profiles, eq(profiles.userId, events.authorId))
    .innerJoin(profileRevisions, eq(profileRevisions.id, profiles.currentRevisionId))
    .where(and(eq(eventRequests.id, requestId), eq(events.authorId, viewer.userId)));
  if (!row) throw new ApiError("NOT_FOUND");
  const requestSet = (await requestsForEvents(reader, [row.event.id])).get(row.event.id) ?? emptyRequestSet();
  const holdingState = await publicHoldingState(reader, row.event, referenceTime);
  return {
    ...eventRequestSummary({ request: row.request, startsAt: row.revision.startsAt }, referenceTime),
    content: eventContentView(row.revision, row.exactEndsAt),
    applicant: { userId: row.event.authorId, displayName: row.authorName },
    decisionReason: row.request.decisionReason,
    withdrawalReason: row.request.withdrawalReason,
    capabilities: requestCapabilitiesFor(viewer, row.request, row.event, holdingState, requestSet),
  };
}
