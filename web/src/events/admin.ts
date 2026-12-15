import { and, asc, count, desc, eq, exists, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { createCursorCodec, cursorTimestamp, parseListQuery, queryListPage } from "@/api/pagination";
import { uuid } from "@/api/request";
import { ApiError, type PageInfo } from "@/api/response";
import type { AccessReader, Viewer } from "@/auth/access";
import { hasAdminScope, requireAdmin, type AdminScope } from "@/auth/admin";
import { noCapabilities } from "@/auth/capabilities";
import type { db } from "@/db/client";
import { eventRequests, eventRevisions, events } from "@/db/content-schema";
import { communityUsers, profileRevisions, profiles } from "@/db/schema";
import { authorView, type PublicAuthor, type RequestSummary } from "@/notices/notices";
import { eventContentView } from "./event-detail";
import {
  eventEffectiveEndSql, eventExactEndsAt, eventHoldingStateSql, resolveEventHoldingState, type HoldingState,
} from "./holding-state";
import {
  emptyRequestSet, eventRequestSummary, needsDateCorrection, publicationState, requestsForEvents,
  type EventReviewRequest, type ManagedEvent, type ManagedEventListItem,
} from "./my-events";
import { withdrawRequestsOfEndedEvents } from "./request-expiry";

type EventRow = typeof events.$inferSelect;
type EventRequestRow = typeof eventRequests.$inferSelect;
type Database = Pick<typeof db, "transaction">;

/** API設計書 §3「お知らせ・イベント審査」。イベントの status=all は取り下げ済みの履歴も含む。 */
export function parseAdminEventRequestQuery(url: URL) {
  return parseListQuery(url, {
    status: z.enum(["pending", "approved", "rejected", "all"]).default("pending"),
    kind: z.enum(["all", "new", "edit"]).default("all"),
  });
}

/** API設計書 §3「公開管理」。 */
export function parseAdminEventQuery(url: URL) {
  return parseListQuery(url, { publicationState: z.enum(["all", "public", "hidden"]).default("all") });
}

const cursorPosition = z.tuple([z.string(), uuid]);
/** 審査対象の申請の公開本体の版（未公開の本体では NULL）。申請版と区別する別名。 */
const publicRevision = alias(eventRevisions, "public_event_revision");

/**
 * 強制非表示・復元に必要な管理権限。職員主催は学校管理者のみ、在校生・卒業生主催は有効な両管理者
 * （共通認可条件表 §3 AD-07。在校生・卒業生兼アプリ管理者の自己主催分も操作可）。
 */
export function eventVisibilityScope(originKind: EventRow["originKind"]): AdminScope {
  return originKind === "staff" ? "school" : "any";
}

/**
 * 審査できる申請か（自己審査・状態・要開催日修正・開催状態）。実行時は `decideEventRequest` で同じ条件を再判定する。
 * 公開本体への編集申請は、公開本体が開催予定のときだけ審査できる（API設計書 §9：終了・中止後は審査を拒否）。
 */
function canReview(viewer: Viewer, row: {
  request: Pick<EventRequestRow, "status" | "requestKind">;
  authorId: string;
  publicRevisionId: string | null;
  startsAt: Date;
  holdingState: HoldingState | null;
}, referenceTime: Date) {
  if (row.request.status !== "pending" || row.authorId === viewer.userId) return false;
  if (needsDateCorrection(row.request, row.startsAt, referenceTime)) return false;
  return row.request.requestKind === "new"
    ? row.publicRevisionId === null
    : row.publicRevisionId !== null && row.holdingState === "scheduled";
}

/**
 * 管理者が審査一覧・詳細で取得できる申請。職員は即時公開で申請を作らないため、在校生・卒業生主催の申請だけを対象にする。
 * 在校生・卒業生主催のイベントは有効な両管理者が管理できるため、管理者区分による絞り込みはない。
 */
function reviewAccess(): SQL {
  return ne(events.originKind, "staff");
}

const reviewHoldingState = (referenceTime: Date) => sql<HoldingState | null>`CASE
  WHEN ${events.publicRevisionId} IS NULL THEN NULL
  ELSE ${eventHoldingStateSql(referenceTime, publicRevision)}
END`;

/**
 * 開催終了の期限同期（DB・ER設計書 §7）を、管理者の一覧・詳細の読み取りの前に確定する。
 * 本人向けの同期と同じ処理を、終了した公開本体に pending の編集申請が残るイベントごとに行う
 * （別のイベントのロック待ちで同期を見送らないよう、対象のイベントごとに分ける）。
 *
 * 一覧の取得では、表示対象外のイベントのロック待ちが応答に積み重ならないよう、同期全体の待ち時間を `budgetMs` に収める。
 * 各イベントには残り時間の半分をロック1回の上限として渡し（本体と申請の2回で残り時間以内）、使い切ったら残りを見送る。
 * 見送った申請は審査不可として表示され、審査・詳細の取得時にそのイベントの同期で取り下げられる。
 */
export async function syncEndedEventRequests(
  database: Database & AccessReader, { budgetMs = listSyncBudgetMs, now = () => performance.now() } = {},
) {
  const deadline = now() + budgetMs;
  const candidates = await database.select({ id: events.id }).from(events)
    .innerJoin(eventRevisions, eq(eventRevisions.id, events.publicRevisionId))
    .where(and(isNull(events.cancelledAt), sql`now() >= ${eventEffectiveEndSql()}`, exists(
      database.select({ id: eventRequests.id }).from(eventRequests).where(and(
        eq(eventRequests.eventId, events.id), eq(eventRequests.status, "pending"), eq(eventRequests.requestKind, "edit"),
      )),
    )));
  let skipped = 0;
  for (const { id } of candidates) {
    const lockTimeoutMs = Math.min(Math.floor((deadline - now()) / 2), 2_000);
    if (lockTimeoutMs < minLockTimeoutMs) {
      skipped += 1;
      continue;
    }
    await withdrawRequestsOfEndedEvents(database, { eventId: id }, { lockTimeoutMs });
  }
  return { synced: candidates.length - skipped, skipped };
}

/** 一覧の取得1回で期限同期に使う待ち時間の合計の上限（ミリ秒）。 */
const listSyncBudgetMs = 2_000;
/** これより短いロック待ちでは同期を試みず、見送る。 */
const minLockTimeoutMs = 20;

/** 審査一覧の1行。API は `request` だけを返し、題名・申請者・開催日時と操作可否は画面の表示に使う。 */
export type AdminEventRequestRow = {
  request: RequestSummary;
  title: string;
  applicant: PublicAuthor;
  originKind: EventRow["originKind"];
  startsAt: string;
  endsAt: string | null;
  canReview: boolean;
};

/** 公開管理一覧の1行。API は `event` だけを返し、主催者と指定された終了日時は画面の表示に使う。 */
export type AdminEventRow = { event: ManagedEventListItem; author: PublicAuthor; endsAt: string | null };

/**
 * API-AE-01。有効な両管理者が申請を探す。承認待ちは元の受付日時の古い順、それ以外は新しい順（API設計書 §3）。
 * 取り下げ済みは承認待ちに含めず、status=all の履歴にだけ含める。管理者本人の申請も一覧に残し、審査不可とする。
 * 行と件数は同一スナップショットで取得する（repeatable read のトランザクション内で呼び出す）。
 */
export async function listAdminEventRequests(
  reader: AccessReader,
  viewer: Viewer,
  { status, kind, cursor, limit }: ReturnType<typeof parseAdminEventRequestQuery>,
  referenceTime: Date,
): Promise<{ data: { items: AdminEventRequestRow[] }; page: PageInfo }> {
  requireAdmin(viewer, "any");
  const pending = status === "pending";
  const codec = createCursorCodec({
    actorId: viewer.userId, list: "admin/event-requests", filters: { status, kind },
    sort: pending ? "submittedAt:asc,id:asc" : "submittedAt:desc,id:desc",
  }, cursorPosition);
  const last = codec.decode(cursor);
  const order = pending ? asc : desc;
  return queryListPage({
    authorized: reviewAccess(),
    filters: and(
      status === "all" ? undefined : eq(eventRequests.status, status),
      kind === "all" ? undefined : eq(eventRequests.requestKind, kind),
    ),
    after: last ? sql`(${eventRequests.submittedAt}, ${eventRequests.id}) ${sql.raw(pending ? ">" : "<")}
      (${last[0]}::timestamptz, ${last[1]}::uuid)` : undefined,
    limit,
    rows: (where, take) => reader.select({
      request: eventRequests,
      authorId: events.authorId,
      authorName: profileRevisions.displayName,
      authorProfileState: communityUsers.profileState,
      originKind: events.originKind,
      publicRevisionId: events.publicRevisionId,
      title: eventRevisions.title,
      startsAt: eventRevisions.startsAt,
      endsAt: eventRevisions.endsAt,
      holdingState: reviewHoldingState(referenceTime),
      cursorAt: cursorTimestamp(eventRequests.submittedAt),
    }).from(eventRequests)
      .innerJoin(events, eq(events.id, eventRequests.eventId))
      .innerJoin(eventRevisions, eq(eventRevisions.id, eventRequests.revisionId))
      .leftJoin(publicRevision, eq(publicRevision.id, events.publicRevisionId))
      .innerJoin(communityUsers, eq(communityUsers.userId, events.authorId))
      // 投稿者のプロフィール行は保証されないため、外部結合で行を残す（件数と行をそろえる）。
      .leftJoin(profiles, eq(profiles.userId, events.authorId))
      .leftJoin(profileRevisions, eq(profileRevisions.id, profiles.currentRevisionId))
      .where(where).orderBy(order(eventRequests.submittedAt), order(eventRequests.id)).limit(take),
    count: async (where) => {
      const [row] = await reader.select({ total: count() }).from(eventRequests)
        .innerJoin(events, eq(events.id, eventRequests.eventId)).where(where);
      return row.total;
    },
    cursorFor: (row) => codec.encode([row.cursorAt, row.request.id]),
    toItem: (row) => ({
      request: eventRequestSummary(row, referenceTime),
      title: row.title,
      applicant: authorView(row.authorId, row.authorName, row.authorProfileState),
      originKind: row.originKind,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt?.toISOString() ?? null,
      canReview: canReview(viewer, row, referenceTime),
    }),
  });
}

/**
 * API-AE-02。申請の本文・申請者・結果。取り下げ済みも履歴として閲覧できる（閲覧専用）。
 * `eventId` を渡すと、そのイベントの申請だけを返す（画面の URL の組み合わせの確認）。
 * 申請と本体の状態を複数の文で読むため、repeatable read のトランザクション内で呼び出す。
 */
export async function loadAdminEventRequest(
  reader: AccessReader, viewer: Viewer, requestId: string, referenceTime: Date, eventId?: string,
): Promise<EventReviewRequest> {
  return (await loadAdminEventRequestScreen(reader, viewer, requestId, referenceTime, eventId)).request;
}

/** 申請詳細の画面（AD-07）の値。API の `request` に、画面だけで示す主催区分と今の公開状態を添える。 */
export async function loadAdminEventRequestScreen(
  reader: AccessReader, viewer: Viewer, requestId: string, referenceTime: Date, eventId?: string,
): Promise<{ request: EventReviewRequest; originKind: EventRow["originKind"]; publicationState: ManagedEvent["publicationState"] }> {
  requireAdmin(viewer, "any");
  const [row] = await reader.select({
    request: eventRequests,
    originKind: events.originKind,
    forcedHiddenAt: events.forcedHiddenAt,
    revision: eventRevisions,
    exactEndsAt: eventExactEndsAt,
    authorId: events.authorId,
    publicRevisionId: events.publicRevisionId,
    holdingState: reviewHoldingState(referenceTime),
    authorName: profileRevisions.displayName,
    authorProfileState: communityUsers.profileState,
  }).from(eventRequests)
    .innerJoin(events, eq(events.id, eventRequests.eventId))
    .innerJoin(eventRevisions, eq(eventRevisions.id, eventRequests.revisionId))
    .leftJoin(publicRevision, eq(publicRevision.id, events.publicRevisionId))
    .innerJoin(communityUsers, eq(communityUsers.userId, events.authorId))
    .innerJoin(profiles, eq(profiles.userId, events.authorId))
    .innerJoin(profileRevisions, eq(profileRevisions.id, profiles.currentRevisionId))
    .where(and(reviewAccess(), eq(eventRequests.id, requestId),
      eventId === undefined ? undefined : eq(events.id, eventId)));
  if (!row) throw new ApiError("NOT_FOUND");
  const startsAt = row.revision.startsAt;
  return {
    request: {
      ...eventRequestSummary({ request: row.request, startsAt }, referenceTime),
      content: eventContentView(row.revision, row.exactEndsAt),
      applicant: authorView(row.authorId, row.authorName, row.authorProfileState),
      decisionReason: row.request.decisionReason,
      withdrawalReason: row.request.withdrawalReason,
      capabilities: { ...noCapabilities, canReview: canReview(viewer, { ...row, startsAt }, referenceTime) },
    },
    originKind: row.originKind,
    publicationState: publicationState(row),
  };
}

/**
 * 管理者が公開管理で取得できる本体。公開済みの本体のうち、強制非表示でないもの、または強制非表示で
 * 閲覧者が管理できるもの（職員主催の強制非表示は学校管理者のみ。API-AE-05）。未公開の本体は審査から扱う。
 */
export function managedEventAccess(viewer: Viewer): SQL {
  if (viewer.roles.schoolManager) return isNotNull(events.publicRevisionId);
  return and(isNotNull(events.publicRevisionId), or(isNull(events.forcedHiddenAt), ne(events.originKind, "staff")))!;
}

function visibilityCapabilities(viewer: Viewer, event: Pick<EventRow, "originKind" | "forcedHiddenAt">) {
  const canManage = hasAdminScope(viewer, eventVisibilityScope(event.originKind));
  return {
    ...noCapabilities,
    canHide: canManage && event.forcedHiddenAt === null,
    canRestore: canManage && event.forcedHiddenAt !== null,
  };
}

/**
 * API-AE-04。取得できる公開済みの本体だけを、作成日時の新しい順に列挙する（API設計書 §3）。
 * 題名・日時と開催状態は公開版から判定する。行と件数は同一スナップショットで取得する。
 */
export async function listAdminEvents(
  reader: AccessReader,
  viewer: Viewer,
  { publicationState: state, cursor, limit }: ReturnType<typeof parseAdminEventQuery>,
  referenceTime: Date,
): Promise<{ data: { items: AdminEventRow[] }; page: PageInfo }> {
  requireAdmin(viewer, "any");
  const filters = { all: undefined, public: isNull(events.forcedHiddenAt), hidden: isNotNull(events.forcedHiddenAt) };
  const codec = createCursorCodec({
    actorId: viewer.userId, list: "admin/events", filters: { publicationState: state }, sort: "createdAt:desc,id:desc",
  }, cursorPosition);
  const last = codec.decode(cursor);
  const { data: { items: rows }, page } = await queryListPage({
    authorized: managedEventAccess(viewer),
    filters: filters[state],
    after: last ? sql`(${events.createdAt}, ${events.id}) < (${last[0]}::timestamptz, ${last[1]}::uuid)` : undefined,
    limit,
    rows: (where, take) => reader.select({
      event: events,
      title: eventRevisions.title,
      startsAt: eventRevisions.startsAt,
      endsAt: eventRevisions.endsAt,
      exactEndsAt: eventExactEndsAt,
      authorName: profileRevisions.displayName,
      authorProfileState: communityUsers.profileState,
      cursorAt: cursorTimestamp(events.createdAt),
    }).from(events).innerJoin(eventRevisions, eq(eventRevisions.id, events.publicRevisionId))
      .innerJoin(communityUsers, eq(communityUsers.userId, events.authorId))
      // 投稿者のプロフィール行は保証されないため、外部結合で行を残す（件数と行をそろえる）。
      .leftJoin(profiles, eq(profiles.userId, events.authorId))
      .leftJoin(profileRevisions, eq(profileRevisions.id, profiles.currentRevisionId))
      .where(where).orderBy(desc(events.createdAt), desc(events.id)).limit(take),
    count: async (where) => {
      const [row] = await reader.select({ total: count() }).from(events).where(where);
      return row.total;
    },
    cursorFor: (row) => codec.encode([row.cursorAt, row.event.id]),
    toItem: (row) => row,
  });
  const requests = await requestsForEvents(reader, rows.map(({ event }) => event.id));
  const items = rows.map(({ event, authorName, authorProfileState, ...revision }): AdminEventRow => {
    const { latest, pending } = requests.get(event.id) ?? emptyRequestSet();
    const resolved = resolveEventHoldingState(
      { ...revision, endsAtHasSubmillisecond: revision.exactEndsAt !== null }, event.cancelledAt, referenceTime,
    );
    return {
      event: {
        id: event.id,
        version: event.version,
        title: revision.title,
        startsAt: revision.startsAt.toISOString(),
        effectiveEndsAt: revision.exactEndsAt ?? resolved.effectiveEndsAt.toISOString(),
        originKind: event.originKind,
        publicationState: publicationState(event),
        holdingState: resolved.holdingState,
        pendingRequest: pending ? eventRequestSummary(pending, referenceTime) : null,
        latestRequestStatus: latest?.request.status ?? null,
        createdAt: event.createdAt.toISOString(),
        updatedAt: event.updatedAt.toISOString(),
        capabilities: visibilityCapabilities(viewer, event),
      },
      author: authorView(event.authorId, authorName, authorProfileState),
      endsAt: revision.endsAt?.toISOString() ?? null,
    };
  });
  return { data: { items }, page };
}

/**
 * API-AE-05。公開管理の詳細。職員主催の強制非表示は学校管理者だけが取得でき、それ以外は存在を明かさず404。
 * 本体・公開版・申請を複数の文で読むため、repeatable read のトランザクション内で呼び出す。
 */
export async function loadAdminEvent(
  reader: AccessReader, viewer: Viewer, eventId: string, referenceTime: Date,
): Promise<ManagedEvent> {
  requireAdmin(viewer, "any");
  const [row] = await reader.select({
    event: events,
    revision: eventRevisions,
    exactEndsAt: eventExactEndsAt,
    authorName: profileRevisions.displayName,
    authorProfileState: communityUsers.profileState,
  }).from(events)
    .innerJoin(eventRevisions, eq(eventRevisions.id, events.publicRevisionId))
    .innerJoin(communityUsers, eq(communityUsers.userId, events.authorId))
    .innerJoin(profiles, eq(profiles.userId, events.authorId))
    .innerJoin(profileRevisions, eq(profileRevisions.id, profiles.currentRevisionId))
    .where(and(managedEventAccess(viewer), eq(events.id, eventId)));
  if (!row) throw new ApiError("NOT_FOUND");
  const { event, revision } = row;
  const { pending } = (await requestsForEvents(reader, [eventId])).get(eventId) ?? emptyRequestSet();
  const { holdingState } = resolveEventHoldingState(
    { ...revision, endsAtHasSubmillisecond: row.exactEndsAt !== null }, event.cancelledAt, referenceTime,
  );
  return {
    id: event.id,
    version: event.version,
    originKind: event.originKind,
    author: authorView(event.authorId, row.authorName, row.authorProfileState),
    publicationState: publicationState(event),
    publicContent: eventContentView(revision, row.exactEndsAt),
    pendingRequest: pending ? eventRequestSummary(pending, referenceTime) : null,
    deletedContent: null,
    deletedAt: null,
    retentionExpiresAt: null,
    holdingState,
    cancellationReason: holdingState === "cancelled" ? event.cancellationReason : null,
    capabilities: visibilityCapabilities(viewer, event),
  };
}
