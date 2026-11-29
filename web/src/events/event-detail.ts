import { and, eq, sql } from "drizzle-orm";
import { ApiError } from "@/api/response";
import type { AccessReader } from "@/auth/access";
import { publishedEvent } from "@/auth/visibility";
import { eventRequests, eventRevisions, events } from "@/db/content-schema";
import { communityUsers, profileRevisions, profiles } from "@/db/schema";
import { authorView, type PublicAuthor } from "@/notices/notices";
import { eventExactEndsAt, resolveEventHoldingState, type HoldingState } from "./holding-state";

type EventRevision = typeof eventRevisions.$inferSelect;

export type EventContent = {
  title: string;
  description: string;
  startsAt: string;
  endsAt: string | null;
  format: EventRevision["format"];
  venue: string | null;
  participationInfo: string | null;
  externalUrl: string | null;
};

export type PublicEvent = {
  id: string;
  content: EventContent;
  author: PublicAuthor;
  originKind: (typeof events.$inferSelect)["originKind"];
  createdAt: string;
  updatedAt: string;
  effectiveEndsAt: string;
  holdingState: HoldingState;
  cancellationReason: string | null;
};

/** 版の値から EventContent を組み立てる。endsAt はマイクロ秒の端数があれば DB の精度の文字列を使う。 */
export function eventContentView(
  revision: Pick<EventRevision, "title" | "description" | "startsAt" | "endsAt" | "format" | "venue" | "participationInfo" | "externalUrl">,
  exactEndsAt: string | null = null,
): EventContent {
  return {
    title: revision.title,
    description: revision.description,
    startsAt: revision.startsAt.toISOString(),
    endsAt: exactEndsAt ?? revision.endsAt?.toISOString() ?? null,
    format: revision.format,
    venue: revision.venue,
    participationInfo: revision.participationInfo,
    externalUrl: revision.externalUrl,
  };
}

/** 公開版を承認した時刻。審査を経た版だけが値を持ち、職員が直接公開した版は null。 */
const publicRevisionApprovedAt = sql<Date | null>`(
  SELECT max(${eventRequests.decidedAt}) FROM ${eventRequests}
  WHERE ${eventRequests.eventId} = ${events.id}
    AND ${eventRequests.revisionId} = ${events.publicRevisionId}
    AND ${eventRequests.status} = 'approved'
)`.mapWith(eventRequests.decidedAt);

/**
 * API-EV-03。公開版があり強制非表示でないイベントだけを返し、それ以外は存在を明かさず404とする。
 * 審査中の申請版は参照せず、開催状態は公開版の日時と本体の中止日時から判定する。
 * updatedAt は公開内容の更新時刻とし、審査を経た版は承認時刻、職員が直接公開した版は版の作成時刻を使う。
 */
export async function loadPublicEvent(reader: AccessReader, eventId: string, referenceTime: Date): Promise<PublicEvent> {
  return (await loadPublicEventForScreen(reader, eventId, referenceTime)).event;
}

/**
 * 画面用。PublicEvent に加え、主催者のプロフィールが公開中か（プロフィールへのリンクを出せるか）を返す。
 * 公開状態は表示名から推測せず、DB の値で判定する。API の応答には含めない。
 */
export async function loadPublicEventForScreen(
  reader: AccessReader, eventId: string, referenceTime: Date,
): Promise<{ event: PublicEvent; authorProfilePublic: boolean }> {
  const [row] = await reader.select({
    id: events.id,
    revision: eventRevisions,
    exactEndsAt: eventExactEndsAt,
    originKind: events.originKind,
    createdAt: events.createdAt,
    cancelledAt: events.cancelledAt,
    cancellationReason: events.cancellationReason,
    authorId: communityUsers.userId,
    authorName: profileRevisions.displayName,
    authorProfileState: communityUsers.profileState,
    approvedAt: publicRevisionApprovedAt,
  }).from(events)
    .innerJoin(eventRevisions, and(eq(eventRevisions.eventId, events.id), eq(eventRevisions.id, events.publicRevisionId)))
    .innerJoin(communityUsers, eq(communityUsers.userId, events.authorId))
    .innerJoin(profiles, eq(profiles.userId, communityUsers.userId))
    .innerJoin(profileRevisions, eq(profileRevisions.id, profiles.currentRevisionId))
    .where(and(eq(events.id, eventId), publishedEvent()));
  if (!row) throw new ApiError("NOT_FOUND");

  const { revision } = row;
  const { holdingState, effectiveEndsAt } = resolveEventHoldingState(
    { ...revision, endsAtHasSubmillisecond: row.exactEndsAt !== null }, row.cancelledAt, referenceTime,
  );
  const event: PublicEvent = {
    id: row.id,
    content: eventContentView(revision, row.exactEndsAt),
    author: authorView(row.authorId, row.authorName, row.authorProfileState),
    originKind: row.originKind,
    createdAt: row.createdAt.toISOString(),
    updatedAt: (row.approvedAt ?? revision.createdAt).toISOString(),
    effectiveEndsAt: row.exactEndsAt ?? effectiveEndsAt.toISOString(),
    holdingState,
    cancellationReason: holdingState === "cancelled" ? row.cancellationReason : null,
  };
  return { event, authorProfilePublic: row.authorProfileState === "public" };
}
