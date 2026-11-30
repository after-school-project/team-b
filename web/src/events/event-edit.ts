import { and, eq } from "drizzle-orm";
import { ApiError } from "@/api/response";
import type { AccessReader, Viewer } from "@/auth/access";
import { eventRequests, eventRevisions, events } from "@/db/content-schema";
import { eventContentView, type EventContent } from "./event-detail";
import { eventExactEndsAt, resolveEventHoldingState, type HoldingState } from "./holding-state";

export type EditableEvent = {
  id: string;
  version: number;
  publicationState: "public" | "hidden";
  holdingState: HoldingState;
  content: EventContent;
  hasPendingRequest: boolean;
  /** API-EV-04 の条件（プロフィール公開中・未終了・未中止・別の pending なし）を表示時点で満たすか。実行時は再認可する。 */
  canEdit: boolean;
};

/**
 * EV-03 の公開後編集の初期値。本人の公開済みイベントだけを返し、強制非表示中も本人には返す。
 * 未公開・他人・存在しないイベントは存在を明かさず404とする。審査中の申請版は初期値に使わない。
 */
export async function loadEditableEvent(
  reader: AccessReader, viewer: Viewer, eventId: string, referenceTime: Date,
): Promise<EditableEvent> {
  const [row] = await reader.select({
    id: events.id,
    authorId: events.authorId,
    version: events.version,
    forcedHiddenAt: events.forcedHiddenAt,
    cancelledAt: events.cancelledAt,
    revision: eventRevisions,
    exactEndsAt: eventExactEndsAt,
  }).from(events)
    .innerJoin(eventRevisions, and(eq(eventRevisions.eventId, events.id), eq(eventRevisions.id, events.publicRevisionId)))
    .where(eq(events.id, eventId));
  if (!row || row.authorId !== viewer.userId) throw new ApiError("NOT_FOUND");

  const [pending] = await reader.select({ id: eventRequests.id }).from(eventRequests)
    .where(and(eq(eventRequests.eventId, eventId), eq(eventRequests.status, "pending"))).limit(1);
  const { holdingState } = resolveEventHoldingState(
    { ...row.revision, endsAtHasSubmillisecond: row.exactEndsAt !== null }, row.cancelledAt, referenceTime,
  );
  const hasPendingRequest = pending !== undefined;
  return {
    id: row.id,
    version: row.version,
    publicationState: row.forcedHiddenAt ? "hidden" : "public",
    holdingState,
    content: eventContentView(row.revision, row.exactEndsAt),
    hasPendingRequest,
    canEdit: viewer.profileState === "public" && holdingState === "scheduled" && !hasPendingRequest,
  };
}
