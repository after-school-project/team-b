import { and, eq, sql, type SQLWrapper } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";
import { alias } from "drizzle-orm/pg-core";
import type { AccessReader, Viewer } from "@/auth/access";
import { canWriteContent } from "@/auth/access";
import { hasAdminScope, scopeForTarget } from "@/auth/admin";
import { isOwner } from "@/auth/ownership";
import { channelAliases, channelComments, channels } from "@/db/content-schema";
import { communityUsers } from "@/db/schema";
import { publicDisplayName } from "@/reports/case-access";
import { canReportOther } from "@/reports/target-access";

/**
 * チャンネル・コメントの行の取得と、閲覧者に応じた DTO への投影（API設計書 19節 DTO、共通認可条件表 3.1節）。
 *
 * - 匿名の書き込みでは、一般利用者向けの DTO に書き手の利用者ID・表示名・所属を入れない。記号と、閲覧者本人の
 *   書き込みかどうか（isSelf）だけを返す。操作の可否はDB上の実際の書き手で判定し、結果だけを capabilities で返す。
 * - 非表示のチャンネルの中身は、作成者本人と、そのチャンネルを管理できる管理者（作成者がアプリ管理者なら学校管理者）
 *   だけに返す。削除済みは誰にも中身を返さない。
 * - コメントは、コメント自身か親チャンネルが削除済みなら削除済みとして扱う（DB・ER設計書 4.1節）。
 */

export type PublicationState = "public" | "hidden" | "deleted";

/** API設計書 19節 ChannelWriter。 */
export type ChannelWriter =
  | { anonymous: false; author: { userId: string; displayName: string }; isSelf: boolean }
  | { anonymous: true; alias: string; isSelf: boolean };

/** プロフィール非表示中など、公開している表示名がない利用者の表示。 */
const undisclosedName = "表示名非公開";

const creator = alias(communityUsers, "channel_creator");
const author = alias(communityUsers, "comment_author");
const parent = alias(channels, "parent_channel");
const parentCreator = alias(communityUsers, "parent_channel_creator");

function aliasOf(channelId: SQLWrapper, userId: SQLWrapper) {
  return sql<string | null>`(SELECT ${channelAliases.alias} FROM ${channelAliases}
    WHERE ${channelAliases.channelId} = ${channelId} AND ${channelAliases.userId} = ${userId})`;
}

/** 一覧の並びと30日の区分に使う日時。最後の書き込み日時、なければ作成日時。 */
export const channelActivityAt = sql<Date>`coalesce(${channels.lastCommentedAt}, ${channels.createdAt})`;

const channelColumns = (reader: AccessReader) => ({
  id: channels.id,
  builtinCode: channels.builtinCode,
  creatorId: channels.creatorId,
  creatorAnonymous: channels.creatorAnonymous,
  name: channels.name,
  description: channels.description,
  forcedHiddenAt: channels.forcedHiddenAt,
  deletedAt: channels.deletedAt,
  version: channels.version,
  createdAt: channels.createdAt,
  activityAt: sql<string>`${channelActivityAt}`.mapWith((value: string | Date) => new Date(value)),
  creatorSchoolManager: creator.schoolManager,
  creatorAppManager: creator.appManager,
  creatorName: publicDisplayName(reader, channels.creatorId),
  creatorAlias: sql<string | null>`CASE WHEN ${channels.creatorAnonymous} THEN ${aliasOf(channels.id, channels.creatorId)} END`,
});

/** チャンネルの行。作成者の管理権限・公開表示名・匿名の記号を含む。 */
export function selectChannels(reader: AccessReader) {
  return reader.select(channelColumns(reader)).from(channels).leftJoin(creator, eq(creator.userId, channels.creatorId));
}

export type ChannelRow = Awaited<ReturnType<typeof selectChannels>>[number];

const commentColumns = (reader: AccessReader) => ({
  id: channelComments.id,
  channelId: channelComments.channelId,
  authorId: channelComments.authorId,
  anonymous: channelComments.anonymous,
  body: channelComments.body,
  forcedHiddenAt: channelComments.forcedHiddenAt,
  deletedAt: channelComments.deletedAt,
  version: channelComments.version,
  createdAt: channelComments.createdAt,
  authorSchoolManager: author.schoolManager,
  authorAppManager: author.appManager,
  authorName: publicDisplayName(reader, channelComments.authorId),
  authorAlias: sql<string | null>`CASE WHEN ${channelComments.anonymous}
    THEN ${aliasOf(channelComments.channelId, channelComments.authorId)} END`,
  parentBuiltinCode: parent.builtinCode,
  parentCreatorId: parent.creatorId,
  parentHiddenAt: parent.forcedHiddenAt,
  parentDeletedAt: parent.deletedAt,
  parentCreatorSchoolManager: parentCreator.schoolManager,
  parentCreatorAppManager: parentCreator.appManager,
});

/** コメントの行。書き手の管理権限・公開表示名・匿名の記号と、親チャンネルの状態を含む。 */
export function selectComments(reader: AccessReader) {
  return reader.select(commentColumns(reader)).from(channelComments)
    .innerJoin(author, eq(author.userId, channelComments.authorId))
    .innerJoin(parent, eq(parent.id, channelComments.channelId))
    .leftJoin(parentCreator, eq(parentCreator.userId, parent.creatorId));
}

export type CommentRow = Awaited<ReturnType<typeof selectComments>>[number];

/** コメント一覧のカーソル用の列を加えた取得。 */
export function selectCommentsWithCursor<T extends SelectedFields>(reader: AccessReader, extra: T) {
  return reader.select({ ...commentColumns(reader), ...extra }).from(channelComments)
    .innerJoin(author, eq(author.userId, channelComments.authorId))
    .innerJoin(parent, eq(parent.id, channelComments.channelId))
    .leftJoin(parentCreator, eq(parentCreator.userId, parent.creatorId));
}

function stateOf(row: { forcedHiddenAt: Date | null; deletedAt: Date | null }): PublicationState {
  return row.deletedAt ? "deleted" : row.forcedHiddenAt ? "hidden" : "public";
}

/** 対象者（作成者・書き手）の管理権限から、閲覧者がその対象を非表示・復元できるか。 */
function canManage(viewer: Viewer, roles: { schoolManager: boolean | null; appManager: boolean | null }): boolean {
  return hasAdminScope(viewer, scopeForTarget({ schoolManager: roles.schoolManager === true, appManager: roles.appManager === true }));
}

type ChannelAccessRow = Pick<ChannelRow, "builtinCode" | "creatorId" | "forcedHiddenAt" | "deletedAt"> & {
  creatorSchoolManager: boolean | null; creatorAppManager: boolean | null;
};

/** チャンネルを管理（非表示・復元）できる管理者か。既定のチャンネルは管理の対象外。 */
export function canManageChannel(viewer: Viewer, row: ChannelAccessRow): boolean {
  return row.builtinCode === null && row.creatorId !== null
    && canManage(viewer, { schoolManager: row.creatorSchoolManager, appManager: row.creatorAppManager });
}

/** チャンネルの中身（名前・説明・コメント）を返せるか。公開中は全員、非表示は作成者本人と管理できる管理者だけ。 */
export function canViewChannelContent(viewer: Viewer, row: ChannelAccessRow): boolean {
  const state = stateOf(row);
  if (state === "public") return true;
  if (state === "deleted") return false;
  return isOwner(viewer, row.creatorId) || canManageChannel(viewer, row);
}

function writer(viewer: Viewer, input: {
  userId: string; anonymous: boolean; alias: string | null; displayName: string | null;
}): ChannelWriter {
  const isSelf = isOwner(viewer, input.userId);
  if (input.anonymous) {
    // 匿名の書き込みは、確保済みの記号と同じトランザクションで保存するため、記号は必ずある。
    if (input.alias === null) throw new Error("匿名の書き込みに記号がありません。");
    return { anonymous: true, alias: input.alias, isSelf };
  }
  return { anonymous: false, author: { userId: input.userId, displayName: input.displayName ?? undisclosedName }, isSelf };
}

/** API設計書 19節 ChannelListItem。説明・作成者・件数を含めない。 */
export function toChannelListItem(row: Pick<ChannelRow, "id" | "name" | "builtinCode" | "activityAt">) {
  return { id: row.id, name: row.name, builtin: row.builtinCode !== null, lastActivityAt: row.activityAt.toISOString() };
}

const noChannelCapabilities = {
  canComment: false, canDelete: false, canReport: false, canHide: false, canRestore: false, canRevealWriter: false,
};

/** API設計書 19節 ChannelView。中身を返せない状態案内では、id・publicationState・builtin 以外を null にする。 */
export function toChannelView(viewer: Viewer, row: ChannelRow, extra: {
  myAlias: string | null;
  otherWritersCommentCount: number | null;
}) {
  const publicationState = stateOf(row);
  const builtin = row.builtinCode !== null;
  if (!canViewChannelContent(viewer, row)) {
    return {
      id: row.id, publicationState, builtin, name: null, description: null, creator: null, createdAt: null,
      lastActivityAt: null, version: null, myAlias: null, deletionImpact: null, capabilities: { ...noChannelCapabilities },
    };
  }
  const manageable = canManageChannel(viewer, row);
  const canDelete = !builtin && isOwner(viewer, row.creatorId);
  const capabilities = {
    canComment: publicationState === "public" && canWriteContent(viewer),
    canDelete,
    // 匿名の書き込みは、通報の可否から書き手が学校管理者だと分からないよう、書き手の権限を問わない（認可表 3.1節）。
    canReport: publicationState === "public" && !builtin && row.creatorId !== null
      && canReportOther(viewer, row.creatorId, !row.creatorAnonymous && row.creatorSchoolManager === true),
    canHide: manageable && publicationState === "public",
    canRestore: manageable && publicationState === "hidden",
    canRevealWriter: viewer.roles.schoolManager && row.creatorAnonymous,
  };
  return {
    id: row.id,
    publicationState,
    builtin,
    name: row.name,
    description: row.description,
    creator: row.creatorId === null ? null : writer(viewer, {
      userId: row.creatorId, anonymous: row.creatorAnonymous, alias: row.creatorAlias, displayName: row.creatorName,
    }),
    createdAt: row.createdAt.toISOString(),
    lastActivityAt: row.activityAt.toISOString(),
    version: row.version,
    myAlias: extra.myAlias,
    deletionImpact: canDelete && extra.otherWritersCommentCount !== null
      ? { otherWritersCommentCount: extra.otherWritersCommentCount } : null,
    capabilities,
  };
}

export type ChannelView = ReturnType<typeof toChannelView>;

/** コメントの状態。コメント自身か親チャンネルが削除済みなら削除済み。 */
export function commentState(row: Pick<CommentRow, "forcedHiddenAt" | "deletedAt" | "parentDeletedAt">): PublicationState {
  if (row.deletedAt || row.parentDeletedAt) return "deleted";
  return row.forcedHiddenAt ? "hidden" : "public";
}

/** 親チャンネルの中身を取得できるか（コメントの取得・本人削除の前提）。 */
export function canViewParent(viewer: Viewer, row: CommentRow): boolean {
  return canViewChannelContent(viewer, {
    builtinCode: row.parentBuiltinCode, creatorId: row.parentCreatorId,
    forcedHiddenAt: row.parentHiddenAt, deletedAt: row.parentDeletedAt,
    creatorSchoolManager: row.parentCreatorSchoolManager, creatorAppManager: row.parentCreatorAppManager,
  });
}

/**
 * 本人削除できる親チャンネルの状態か。親が非表示の間は、書き手がそのチャンネルの作成者本人である場合に限る
 * （共通認可条件表 3.1節、2026-12-19 決定）。
 */
export function parentAllowsSelfDeletion(viewer: Viewer, row: Pick<CommentRow, "parentHiddenAt" | "parentDeletedAt" | "parentCreatorId">): boolean {
  if (row.parentDeletedAt) return false;
  return row.parentHiddenAt === null || isOwner(viewer, row.parentCreatorId);
}

/** API設計書 19節 ChannelCommentView。削除済みと、本文を見られない非表示は writer・body・version を null にする。 */
export function toCommentView(viewer: Viewer, row: CommentRow) {
  const publicationState = commentState(row);
  const own = isOwner(viewer, row.authorId);
  const manageable = canManage(viewer, { schoolManager: row.authorSchoolManager, appManager: row.authorAppManager });
  const base = { id: row.id, channelId: row.channelId, publicationState, createdAt: row.createdAt.toISOString() };
  if (publicationState === "deleted" || (publicationState === "hidden" && !own && !manageable)) {
    return {
      ...base, writer: null, body: null, version: null,
      capabilities: { canDelete: false, canReport: false, canHide: false, canRestore: false, canRevealWriter: false },
    };
  }
  const parentPublic = row.parentHiddenAt === null && row.parentDeletedAt === null;
  return {
    ...base,
    writer: writer(viewer, { userId: row.authorId, anonymous: row.anonymous, alias: row.authorAlias, displayName: row.authorName }),
    body: row.body,
    version: row.version,
    capabilities: {
      canDelete: own && parentAllowsSelfDeletion(viewer, row),
      canReport: publicationState === "public" && parentPublic
        && canReportOther(viewer, row.authorId, !row.anonymous && row.authorSchoolManager),
      canHide: manageable && publicationState === "public",
      canRestore: manageable && publicationState === "hidden",
      canRevealWriter: viewer.roles.schoolManager && row.anonymous,
    },
  };
}

export type ChannelCommentView = ReturnType<typeof toCommentView>;

/** 公開中（非表示・削除済みでない）のチャンネル。一覧・件数・区分に使う。 */
export function publicChannel() {
  return and(sql`${channels.deletedAt} IS NULL`, sql`${channels.forcedHiddenAt} IS NULL`)!;
}
