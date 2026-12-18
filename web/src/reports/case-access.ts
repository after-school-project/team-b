import { and, eq, getTableColumns, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { cursorTimestamp } from "@/api/pagination";
import { ApiError } from "@/api/response";
import type { AccessReader, Viewer } from "@/auth/access";
import { channelAliases, channelComments, channels, qaQuestions, qaResponses } from "@/db/content-schema";
import { reportCases, reports, reportTargets } from "@/db/moderation-schema";
import { communityUsers, profileRevisions, profiles } from "@/db/schema";

const targetChannel = alias(channels, "target_channel");
const targetComment = alias(channelComments, "target_comment");
const commentParent = alias(channels, "target_comment_channel");

/**
 * 対象が削除済みか。チャンネルのコメントは、コメント自身か親チャンネルが削除済みなら削除済みとして扱う
 * （DB・ER設計書 4.1節）。証拠の sourceDeleted、通報詳細・対応メモの伏せ字、削除済み証拠の閲覧、担当の資格に使う。
 */
const sourceDeleted = sql<boolean>`(${qaQuestions.deletedAt} IS NOT NULL OR ${qaResponses.deletedAt} IS NOT NULL
  OR ${targetChannel.deletedAt} IS NOT NULL OR ${targetComment.deletedAt} IS NOT NULL OR ${commentParent.deletedAt} IS NOT NULL)`;
const sourceState = sql<"public" | "hidden" | "deleted">`CASE
  WHEN ${sourceDeleted} THEN 'deleted'
  WHEN ${qaQuestions.forcedHiddenAt} IS NOT NULL OR ${qaResponses.forcedHiddenAt} IS NOT NULL
    OR ${targetChannel.forcedHiddenAt} IS NOT NULL OR ${targetComment.forcedHiddenAt} IS NOT NULL
    OR ${commentParent.forcedHiddenAt} IS NOT NULL
    OR (${reportTargets.kind} = 'profile' AND ${communityUsers.profileState} = 'hidden') THEN 'hidden'
  ELSE 'public' END`;

/** 対象が匿名のチャンネル・コメントか。 */
const targetAnonymous = sql<boolean>`coalesce(${targetChannel.creatorAnonymous}, ${targetComment.anonymous}, false)`;
/** 匿名の対象の記号。匿名でなければ null。 */
const targetAlias = sql<string | null>`CASE WHEN ${targetAnonymous} THEN (SELECT ${channelAliases.alias} FROM ${channelAliases}
  WHERE ${channelAliases.channelId} = coalesce(${targetChannel.id}, ${targetComment.channelId})
    AND ${channelAliases.userId} = ${communityUsers.userId}) END`;

export function caseSource(reader: AccessReader, dateColumn = reportCases.updatedAt) {
  return reader.select({
    ...getTableColumns(reportCases), targetType: reportTargets.kind, subjectUserId: communityUsers.userId,
    subjectAppManager: communityUsers.appManager, questionId: reportTargets.questionId, responseId: reportTargets.responseId,
    channelId: reportTargets.channelId, channelCommentId: reportTargets.channelCommentId,
    sourceDeleted: sourceDeleted.as("source_deleted"), sourceState: sourceState.as("source_state"),
    anonymousAlias: targetAlias.as("anonymous_alias"),
    subjectName: publicDisplayName(reader, communityUsers.userId).as("subject_name"),
    label: sql<string | null>`CASE WHEN ${sourceState} = 'public' THEN CASE ${reportTargets.kind}
      WHEN 'question' THEN ${qaQuestions.title} WHEN 'response' THEN ${qaResponses.authorLabel}
      WHEN 'channel' THEN ${targetChannel.name}
      WHEN 'channel_comment' THEN CASE WHEN ${targetAnonymous} THEN '匿名#' || ${targetAlias}
        ELSE ${publicDisplayName(reader, communityUsers.userId)} END
      ELSE ${publicDisplayName(reader, communityUsers.userId)} END ELSE NULL END`.as("label"),
    assigneeName: publicDisplayName(reader, reportCases.assigneeId).as("assignee_name"),
    reportCount: sql<number>`(${reader.select({ total: sql`count(*)::int` }).from(reports)
      .where(eq(reports.caseId, reportCases.id))})`.as("report_count"),
    cursorAt: cursorTimestamp(dateColumn).as("cursor_at"),
  }).from(reportCases)
    .innerJoin(reportTargets, eq(reportTargets.id, reportCases.targetId))
    .leftJoin(qaQuestions, eq(qaQuestions.id, reportTargets.questionId))
    .leftJoin(qaResponses, eq(qaResponses.id, reportTargets.responseId))
    .leftJoin(targetChannel, eq(targetChannel.id, reportTargets.channelId))
    .leftJoin(targetComment, eq(targetComment.id, reportTargets.channelCommentId))
    .leftJoin(commentParent, eq(commentParent.id, targetComment.channelId))
    .innerJoin(communityUsers, eq(communityUsers.userId, sql`coalesce(${reportTargets.subjectUserId}, ${qaQuestions.authorId},
      ${qaResponses.authorId}, ${targetChannel.creatorId}, ${targetComment.authorId})`));
}

/** 一覧・件数・詳細・措置で同じ閲覧範囲と案件期限を使う。 */
export function viewableCases(viewer: Pick<Viewer, "roles">, now?: Date): SQL {
  const at = now ? sql`${now.toISOString()}::timestamptz` : sql`now()`;
  return and(
    sql`(${reportCases.closedAt} IS NULL OR ${reportCases.closedAt} + interval '1 year' > ${at})`,
    viewer.roles.schoolManager ? undefined : and(
      eq(reportCases.schoolOnly, false), eq(reportCases.handoffPending, false), eq(communityUsers.appManager, false),
    ),
  )!;
}

export async function requireViewableCase(reader: AccessReader, viewer: Pick<Viewer, "roles">, caseId: string, now?: Date) {
  const [row] = await caseSource(reader).where(and(eq(reportCases.id, caseId), viewableCases(viewer, now)));
  if (!row) throw new ApiError("NOT_FOUND");
  return row;
}

export function eligibleManager(schoolOnly: boolean): SQL {
  return and(
    eq(communityUsers.provisioningStatus, "ready"), eq(communityUsers.eligibilityStatus, "verified"),
    eq(communityUsers.accountStatus, "active"),
    schoolOnly ? eq(communityUsers.schoolManager, true) : or(
      eq(communityUsers.schoolManager, true), and(eq(communityUsers.appManager, true), eq(communityUsers.profileState, "public")),
    ),
  )!;
}

export function requiresSchoolAssignee(row: Awaited<ReturnType<typeof requireViewableCase>>): boolean {
  return row.schoolOnly || row.subjectAppManager || row.sourceDeleted;
}

/** 現在の公開版の表示名を取得する。非表示中は利用者IDだけを表示できる。 */
export function publicDisplayName(reader: AccessReader, userId: SQLWrapper) {
  const namedUser = alias(communityUsers, "named_user");
  return sql<string | null>`(${reader.select({ name: profileRevisions.displayName }).from(profiles)
    .innerJoin(namedUser, and(eq(namedUser.userId, profiles.userId), eq(namedUser.profileState, "public")))
    .innerJoin(profileRevisions, eq(profileRevisions.id, profiles.currentRevisionId))
    .where(sql`${profiles.userId} = ${userId}`)})`;
}
