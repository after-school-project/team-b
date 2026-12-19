import { and, count, desc, eq, exists, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { createCursorCodec, cursorTimestamp, parseListQuery, queryListPage } from "@/api/pagination";
import { parseQuery, uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import type { AccessReader, Viewer } from "@/auth/access";
import type { db } from "@/db/client";
import { channelAliases, channelComments, channels } from "@/db/content-schema";
import { communityUsers } from "@/db/schema";
import { publicDisplayName } from "@/reports/case-access";
import { findAlias } from "./aliases";
import {
  canViewChannelContent, canViewParent, channelActivityAt, publicChannel, selectChannels, selectComments,
  selectCommentsWithCursor, toChannelListItem, toChannelView, toCommentView, type ChannelView,
} from "./views";

/**
 * チャンネルの取得（API-CH-01・03・05・08、API-ACH-03。画面ID CH-01・CH-02）。
 * 認可は共通認可条件表 3.1節、並びと区分は API設計書 19節「一覧と並び」に従う。
 */

type Database = Pick<typeof db, "transaction">;

/** 同じ DB スナップショットで読む。版番号と削除の確認の件数など、組み合わせて返す値の食い違いを避ける。 */
function readSnapshot<T>(database: Database, read: (reader: AccessReader) => Promise<T>): Promise<T> {
  return database.transaction(read, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** 一覧の区分の境目（日）。 */
const inactiveAfterDays = 30;

export function parseChannelListQuery(url: URL) {
  return parseListQuery(url, { activity: z.enum(["active", "inactive"]).default("active") });
}

function activityCondition(activity: "active" | "inactive"): SQL {
  const boundary = sql`now() - make_interval(days => ${inactiveAfterDays})`;
  return activity === "active" ? sql`${channelActivityAt} > ${boundary}` : sql`${channelActivityAt} <= ${boundary}`;
}

/**
 * チャンネル一覧（API-CH-01）。公開中のチャンネルだけを、最後の書き込み日時（なければ作成日時）の降順・ID降順で返す。
 * 30日の区分は DB の現在時刻で算出する。件数は同じ区分の公開中のチャンネル数。
 */
export async function listChannels(reader: AccessReader, viewer: Viewer, query: ReturnType<typeof parseChannelListQuery>) {
  const codec = createCursorCodec({
    actorId: viewer.userId, list: "channels", filters: { activity: query.activity }, sort: "activityAt:desc,id:desc",
  }, z.tuple([z.string(), uuid]));
  const last = codec.decode(query.cursor);
  return queryListPage({
    authorized: publicChannel(),
    filters: activityCondition(query.activity),
    after: last ? sql`(${channelActivityAt}, ${channels.id}) < (${last[0]}::timestamptz, ${last[1]}::uuid)` : undefined,
    limit: query.limit,
    rows: (where, take) => reader.select({
      id: channels.id, name: channels.name, builtinCode: channels.builtinCode,
      activityAt: sql<string>`${channelActivityAt}`.mapWith((value: string | Date) => new Date(value)),
      cursorAt: cursorTimestamp(channelActivityAt),
    }).from(channels).where(where).orderBy(desc(channelActivityAt), desc(channels.id)).limit(take),
    count: async (where) => (await reader.select({ total: count() }).from(channels).where(where))[0].total,
    cursorFor: (row) => codec.encode([row.cursorAt, row.id]),
    toItem: toChannelListItem,
  });
}

/** 作成者以外の書き手の、削除されていないコメントの件数。チャンネルの削除の確認で示す（CH-06）。 */
async function otherWritersCommentCount(reader: AccessReader, channelId: string, creatorId: string): Promise<number> {
  const [{ total }] = await reader.select({ total: count() }).from(channelComments).where(and(
    eq(channelComments.channelId, channelId), ne(channelComments.authorId, creatorId),
    sql`${channelComments.deletedAt} IS NULL`,
  ));
  return total;
}

/**
 * チャンネルの取得（API-CH-03）。存在しないチャンネルは 404。中身を返せない非表示・削除済みは状態案内だけを返す。
 * myAlias は閲覧者本人の確保済みの記号で、ここでは記号を作らない。deletionImpact は同じスナップショットの件数。
 */
export function loadChannel(database: Database, viewer: Viewer, channelId: string): Promise<ChannelView> {
  return readSnapshot(database, (reader) => readChannel(reader, viewer, channelId));
}

/** `loadChannel` と同じ取得を、呼び出し側が始めた同じスナップショットの読み取りの中で行う（通報案件の詳細 AD-09）。 */
export async function readChannel(reader: AccessReader, viewer: Viewer, channelId: string): Promise<ChannelView> {
  const [row] = await selectChannels(reader).where(eq(channels.id, channelId));
  if (!row) throw new ApiError("NOT_FOUND");
  if (!canViewChannelContent(viewer, row)) return toChannelView(viewer, row, { myAlias: null, otherWritersCommentCount: null });
  const own = row.creatorId !== null && row.creatorId === viewer.userId;
  return toChannelView(viewer, row, {
    myAlias: await findAlias(reader, channelId, viewer.userId),
    otherWritersCommentCount: own ? await otherWritersCommentCount(reader, channelId, viewer.userId) : null,
  });
}

export function parseCommentListQuery(url: URL) {
  const query = parseListQuery(url, { anchorCommentId: uuid.optional() });
  if (query.anchorCommentId !== undefined && query.cursor !== undefined) throw new ApiError("BAD_REQUEST");
  return query;
}

/** 親のチャンネルの中身を取得できることを確認する。できなければ 404（削除済みのコメントを返さない）。 */
async function requireViewableChannel(reader: AccessReader, viewer: Viewer, channelId: string) {
  const [row] = await selectChannels(reader).where(eq(channels.id, channelId));
  if (!row || !canViewChannelContent(viewer, row)) throw new ApiError("NOT_FOUND");
  return row;
}

const commentPosition = z.tuple([z.string(), uuid]);

/**
 * コメント一覧（API-CH-05）。新しい順（作成日時の降順・ID降順）にページングする。削除・非表示のコメントも跡として含める。
 * anchorCommentId を指定した場合は、通常のページ送りで、そのコメントを含むページを返す（通報案件・通知から開いたとき）。
 */
export function listComments(
  database: Database, viewer: Viewer, channelId: string, query: ReturnType<typeof parseCommentListQuery>,
) {
  return readSnapshot(database, async (reader) => {
    await requireViewableChannel(reader, viewer, channelId);
    const codec = createCursorCodec({
      actorId: viewer.userId, list: "channel-comments", filters: { channelId }, sort: "createdAt:desc,id:desc",
    }, commentPosition);
    let last = codec.decode(query.cursor);
    if (query.anchorCommentId !== undefined) last = await anchorPosition(reader, channelId, query.anchorCommentId, query.limit);
    return queryListPage({
      authorized: eq(channelComments.channelId, channelId),
      after: last
        ? sql`(${channelComments.createdAt}, ${channelComments.id}) < (${last[0]}::timestamptz, ${last[1]}::uuid)`
        : undefined,
      limit: query.limit,
      rows: (where, take) => selectCommentsWithCursor(reader, { cursorAt: cursorTimestamp(channelComments.createdAt) })
        .where(where).orderBy(desc(channelComments.createdAt), desc(channelComments.id)).limit(take),
      count: async (where) => (await reader.select({ total: count() }).from(channelComments).where(where))[0].total,
      cursorFor: (row) => codec.encode([row.cursorAt, row.id]),
      toItem: (row) => toCommentView(viewer, row),
    });
  });
}

/**
 * 指定したコメントを含むページの開始位置。先頭からのページ区切り（limit 件ずつ）にそろえ、そのページの直前の行を返す。
 * 先頭のページなら null。チャンネルにないコメントは 404。
 */
async function anchorPosition(reader: AccessReader, channelId: string, commentId: string, limit: number) {
  const [anchor] = await reader.select({ createdAt: cursorTimestamp(channelComments.createdAt) }).from(channelComments)
    .where(and(eq(channelComments.id, commentId), eq(channelComments.channelId, channelId)));
  if (!anchor) throw new ApiError("NOT_FOUND");
  const newer = sql`(${channelComments.createdAt}, ${channelComments.id}) > (${anchor.createdAt}::timestamptz, ${commentId}::uuid)`;
  const [{ total }] = await reader.select({ total: count() }).from(channelComments)
    .where(and(eq(channelComments.channelId, channelId), newer));
  const skip = Math.floor(total / limit) * limit;
  if (skip === 0) return null;
  const [previous] = await reader.select({ id: channelComments.id, createdAt: cursorTimestamp(channelComments.createdAt) })
    .from(channelComments).where(eq(channelComments.channelId, channelId))
    .orderBy(desc(channelComments.createdAt), desc(channelComments.id)).offset(skip - 1).limit(1);
  return [previous.createdAt, previous.id] as [string, string];
}

/** コメントの取得（API-CH-08）。親のチャンネルの中身を取得できなければ 404。 */
export async function loadComment(reader: AccessReader, viewer: Viewer, commentId: string) {
  const [row] = await selectComments(reader).where(eq(channelComments.id, commentId));
  if (!row || !canViewParent(viewer, row)) throw new ApiError("NOT_FOUND");
  return toCommentView(viewer, row);
}

/**
 * 通報案件の対象のコメント（AD-09）。案件を閲覧できることを確認した後に呼ぶ。非表示・復元の可否は、親のチャンネルの中身を
 * 見られるかではなく、コメントの書き手で決まる（共通認可条件表 3.1節）。`canOpen` は、対象の画面（CH-02）で中身を見られるか。
 */
export async function loadCaseComment(reader: AccessReader, viewer: Viewer, commentId: string) {
  const [row] = await selectComments(reader).where(eq(channelComments.id, commentId));
  if (!row) throw new ApiError("NOT_FOUND");
  const { id, channelId, version, capabilities } = toCommentView(viewer, row);
  return { id, channelId, version, capabilities, canOpen: canViewParent(viewer, row) };
}

export const anonymousAliasParam = z.string().regex(/^[0-9a-f]{4}$/);

export function parseRevealQuery(url: URL) {
  return parseQuery(url, {});
}

/**
 * 匿名の書き手の確認（API-ACH-03）。学校管理者だけが呼べる（入口で判定する）。取得だけで、監査ログ・通知・履歴を
 * 作らない（2026-12-12 の決定、MVP要件 OP-11）。対象は、そのチャンネルで匿名の作成・コメントに実際に使われた
 * 記号だけで、確保しただけの記号は存在も返さず 404 にする。本人確認情報は返さない。
 */
export async function revealAnonymousWriter(reader: AccessReader, channelId: string, alias: string) {
  const usedAnonymously = sql`(
    EXISTS (SELECT FROM ${channels} WHERE ${channels.id} = ${channelAliases.channelId}
      AND ${channels.creatorId} = ${channelAliases.userId} AND ${channels.creatorAnonymous})
    OR ${exists(reader.select({ id: channelComments.id }).from(channelComments).where(and(
      eq(channelComments.channelId, channelAliases.channelId), eq(channelComments.authorId, channelAliases.userId),
      eq(channelComments.anonymous, true),
    )))}
  )`;
  const [row] = await reader.select({
    userId: channelAliases.userId,
    displayName: publicDisplayName(reader, channelAliases.userId),
    baseRole: communityUsers.baseRole,
  }).from(channelAliases).innerJoin(communityUsers, eq(communityUsers.userId, channelAliases.userId))
    .where(and(eq(channelAliases.channelId, channelId), eq(channelAliases.alias, alias), usedAnonymously));
  if (!row) throw new ApiError("NOT_FOUND");
  return { channelId, alias, userId: row.userId, displayName: row.displayName, baseRole: row.baseRole };
}
