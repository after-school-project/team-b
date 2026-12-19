import { and, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import { recordAuditLog } from "@/api/audit-log";
import { assertExpectedVersion, commitMutation } from "@/api/mutation";
import { recordNotification } from "@/api/notifications";
import { preserveEvidence, type EvidenceTarget } from "@/api/report-evidence";
import { handoffCasesOfDeletedTarget } from "@/api/report-handoff";
import { recordCaseMeasure, requireChannelMeasureCase } from "@/api/report-measures";
import type { MutationRequest } from "@/api/request";
import { ApiError } from "@/api/response";
import { authorizeActiveEntry, loadAccessState, requireActive, requireProfileWritable, type AccessReader } from "@/auth/access";
import { authorizeAdminEntry, requireAdminForLockedTarget } from "@/auth/admin";
import { channelComments, channels } from "@/db/content-schema";
import { reportCases } from "@/db/moderation-schema";
import type { qaVisibilitySchema } from "@/qa/admin-mutations";
import { ensureAlias } from "./aliases";
import { canViewChannelContent, selectChannels } from "./views";
import {
  channelNameKey, type aliasReservationSchema, type channelCommentCreateSchema, type channelCreateSchema,
  type channelDeletionSchema,
} from "./input";

/**
 * チャンネルの更新（API-CH-02・04・06・07・09、API-ACH-01・02）。共通認可条件表 3.1節、API設計書 19節。
 *
 * - ロックは commitMutation の順（利用者 → 対象 → 案件）。コメントとチャンネルの両方を固定する操作は、
 *   テーブル名の順（channel_comments → channels）で取る。
 * - 本人削除は、通報された対象（チャンネルの削除では配下のコメントを含む）の証拠を保全し、担当アプリ管理者の
 *   未終了案件を引継ぎ待ちへ移す。管理者の非表示は削除ではないため、案件を引き継がない（Q&A と同じ）。
 * - 学校管理者は匿名を選べない（2026-12-19 決定）。匿名の指定は 403 FORBIDDEN とし、作成・書き込み・記号の確保を
 *   確定しない。
 */

type Database = Parameters<typeof commitMutation>[0];
type LockedContext = Parameters<Parameters<typeof commitMutation>[1]["execute"]>[0];

const channelLock = (ids: string[]) => ({ stage: "resource" as const, table: channels, idColumn: channels.id, ids });
const commentLock = (ids: string[]) => ({
  stage: "resource" as const, table: channelComments, idColumn: channelComments.id, ids,
});

/** 匿名を選んだ学校管理者を拒否する。記号の確保・書き込みより前に判定する。 */
async function rejectSchoolManagerAnonymous(tx: AccessReader, actorId: string, anonymous: boolean) {
  if (!anonymous) return;
  const viewer = requireActive(await loadAccessState(tx, actorId));
  if (viewer.roles.schoolManager) throw new ApiError("FORBIDDEN");
}

function readChannel(reader: AccessReader, channelId: string) {
  return reader.select({
    id: channels.id, builtinCode: channels.builtinCode, creatorId: channels.creatorId,
    creatorAnonymous: channels.creatorAnonymous, forcedHiddenAt: channels.forcedHiddenAt,
    deletedAt: channels.deletedAt, version: channels.version,
  }).from(channels).where(eq(channels.id, channelId));
}

/** 書き込める（公開中の）チャンネル。存在しなければ 404、非表示・削除済みなら 409 STATE_CONFLICT。 */
async function requireWritableChannel(reader: AccessReader, channelId: string) {
  const [channel] = await readChannel(reader, channelId);
  if (!channel) throw new ApiError("NOT_FOUND");
  if (channel.forcedHiddenAt || channel.deletedAt) throw new ApiError("STATE_CONFLICT");
  return channel;
}

const duplicateName = new ApiError("VALIDATION_FAILED", {
  fields: [{ path: "name", code: "duplicate", message: "同じ名前のチャンネルがあります。" }],
});

function isUniqueViolation(error: unknown, constraint: string): boolean {
  for (let current = error; current instanceof Error || (current && typeof current === "object");) {
    const record = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (record.code === "23505" && record.constraint === constraint) return true;
    current = record.cause;
    if (!current) break;
  }
  return false;
}

/** API-CH-02：チャンネルの作成（CH-03）。名前の重複は 422 duplicate。匿名なら同じ更新で記号を確保する。 */
export async function createChannel(
  database: Database, actorId: string, request: MutationRequest, body: z.output<typeof channelCreateSchema>,
) {
  const nameKey = channelNameKey(body.name);
  try {
    return await commitMutation(database, {
      actorId, request, body,
      authorizeEntry: authorizeActiveEntry(actorId, { profileWritable: true }),
      targets: async (_tx, replay) => replay?.type === "channel" ? [channelLock([replay.id])] : [],
      async authorizeReplay({ tx }, { resource }) {
        if (resource.type !== "channel") throw new ApiError("NOT_FOUND");
        const [channel] = await readChannel(tx, resource.id);
        if (!channel || channel.creatorId !== actorId || channel.deletedAt) throw new ApiError("NOT_FOUND");
      },
      async execute({ tx, now }) {
        await rejectSchoolManagerAnonymous(tx, actorId, body.anonymous);
        // 同じ名前の同時作成は channels_active_name_key の一意制約で止める（23505 → 422）。
        const [existing] = await tx.select({ id: channels.id }).from(channels)
          .where(and(eq(channels.nameKey, nameKey), isNull(channels.deletedAt)));
        if (existing) throw duplicateName;
        const [channel] = await tx.insert(channels).values({
          creatorId: actorId, creatorAnonymous: body.anonymous, name: body.name, nameKey,
          description: body.description, createdAt: now, updatedAt: now,
        }).returning({ id: channels.id, version: channels.version });
        if (body.anonymous) await ensureAlias(tx, channel.id, actorId, now);
        return { status: 201, resource: { type: "channel", id: channel.id }, version: channel.version, state: "public" };
      },
    });
  } catch (error) {
    if (isUniqueViolation(error, "channels_active_name_key")) throw duplicateName;
    throw error;
  }
}

/** チャンネルとその配下のコメントの通報対象（証拠の保全に使う）。 */
async function channelEvidenceTargets(tx: AccessReader, channelId: string): Promise<EvidenceTarget[]> {
  const comments = await tx.select({ id: channelComments.id }).from(channelComments)
    .where(eq(channelComments.channelId, channelId));
  return [
    { kind: "channel", channelId },
    ...comments.map(({ id }) => ({ kind: "channel_comment" as const, channelCommentId: id })),
  ];
}

/**
 * API-CH-04：チャンネルの本人削除（CH-02）。作成者本人・既定以外・未削除。プロフィール非表示中・強制非表示中も可。
 * 確認で示した件数の時点の version と一致しなければ 409（確認の後の書き込みを含めて削除しない）。
 * 配下のコメントの状態は変えず、親の削除によって取得できなくする。
 */
export function deleteChannel(
  database: Database, actorId: string, request: MutationRequest, channelId: string,
  body: z.output<typeof channelDeletionSchema>,
) {
  async function requireOwnChannel(tx: AccessReader) {
    const [channel] = await readChannel(tx, channelId);
    if (!channel || channel.builtinCode !== null || channel.creatorId !== actorId) throw new ApiError("NOT_FOUND");
    return channel;
  }
  return commitMutation(database, {
    actorId, request, body,
    authorizeEntry: authorizeActiveEntry(actorId),
    targets: async () => [channelLock([channelId])],
    async authorizeReplay({ tx }, { resource }) {
      if (resource.type !== "channel" || resource.id !== channelId) throw new ApiError("NOT_FOUND");
      await requireOwnChannel(tx);
    },
    async execute({ tx, now, requireLockedUsers }) {
      const channel = await requireOwnChannel(tx);
      if (channel.deletedAt) throw new ApiError("NOT_FOUND");
      assertExpectedVersion(channel.version, body.expectedVersion);
      // 配下のコメントは親チャンネルのロックで書き込みが止まるため、ここで読む一覧は確定している。
      await preserveEvidence(tx, { targets: await channelEvidenceTargets(tx, channelId) });
      const version = channel.version + 1;
      await tx.update(channels).set({ deletedAt: now, version, updatedAt: now }).where(eq(channels.id, channelId));
      await handoffCasesOfDeletedTarget({ tx, requireLockedUsers }, { target: { kind: "channel", channelId } });
      return { status: 200, resource: { type: "channel", id: channelId }, version, state: "deleted" };
    },
  });
}

/**
 * API-CH-06：コメントの書き込み（CH-02）。チャンネルが公開中であること。通知は作らない。
 * 親チャンネルの最後の書き込み日時・version を更新する（削除の確認の件数を古くする）。
 */
export function createComment(
  database: Database, actorId: string, request: MutationRequest, channelId: string,
  body: z.output<typeof channelCommentCreateSchema>,
) {
  return commitMutation(database, {
    actorId, request, body,
    authorizeEntry: authorizeActiveEntry(actorId, { profileWritable: true }),
    targets: async (_tx, replay) => [
      ...(replay?.type === "channel_comment" ? [commentLock([replay.id])] : []),
      channelLock([channelId]),
    ],
    async authorizeReplay({ tx }, { resource }) {
      if (resource.type !== "channel_comment") throw new ApiError("NOT_FOUND");
      const [comment] = await tx.select({ channelId: channelComments.channelId, authorId: channelComments.authorId })
        .from(channelComments).where(eq(channelComments.id, resource.id));
      if (!comment || comment.channelId !== channelId || comment.authorId !== actorId) throw new ApiError("NOT_FOUND");
      // 再送でも現在の閲覧権限を確認する（API設計書 3節）。親チャンネルの中身を取得できなくなっていれば 404。
      const viewer = requireActive(await loadAccessState(tx, actorId));
      const [channel] = await selectChannels(tx).where(eq(channels.id, channelId));
      if (!channel || !canViewChannelContent(viewer, channel)) throw new ApiError("NOT_FOUND");
    },
    async execute({ tx, now }) {
      const channel = await requireWritableChannel(tx, channelId);
      await rejectSchoolManagerAnonymous(tx, actorId, body.anonymous);
      if (body.anonymous) await ensureAlias(tx, channelId, actorId, now);
      const [comment] = await tx.insert(channelComments).values({
        channelId, authorId: actorId, anonymous: body.anonymous, body: body.body, createdAt: now,
      }).returning({ id: channelComments.id, version: channelComments.version });
      await tx.update(channels).set({ lastCommentedAt: now, version: channel.version + 1, updatedAt: now })
        .where(eq(channels.id, channelId));
      return {
        status: 201, resource: { type: "channel_comment", id: comment.id }, version: comment.version, state: "public",
      };
    },
  });
}

function readComment(reader: AccessReader, commentId: string) {
  return reader.select({
    id: channelComments.id, channelId: channelComments.channelId, authorId: channelComments.authorId,
    deletedAt: channelComments.deletedAt, version: channelComments.version,
    parentCreatorId: channels.creatorId, parentHiddenAt: channels.forcedHiddenAt, parentDeletedAt: channels.deletedAt,
  }).from(channelComments).innerJoin(channels, eq(channels.id, channelComments.channelId))
    .where(eq(channelComments.id, commentId));
}

/** コメントと親チャンネルのロック。親は変わらないため、ロック前に読んでよい。 */
async function commentLocks(tx: AccessReader, commentId: string) {
  const [comment] = await tx.select({ channelId: channelComments.channelId }).from(channelComments)
    .where(eq(channelComments.id, commentId));
  return [commentLock([commentId]), channelLock(comment ? [comment.channelId] : [])];
}

/**
 * API-CH-07：コメントの本人削除（CH-02）。書き手本人・未削除。プロフィール非表示中・強制非表示中も可。
 * 親チャンネルの中身を取得できること。親が非表示の間は、書き手がその作成者本人の場合に限る（2026-12-19 決定）。
 */
export function deleteComment(
  database: Database, actorId: string, request: MutationRequest, commentId: string,
  body: z.output<typeof channelDeletionSchema>,
) {
  async function requireOwnComment(tx: AccessReader) {
    const [comment] = await readComment(tx, commentId);
    if (!comment || comment.authorId !== actorId || comment.parentDeletedAt) throw new ApiError("NOT_FOUND");
    if (comment.parentHiddenAt && comment.parentCreatorId !== actorId) throw new ApiError("NOT_FOUND");
    return comment;
  }
  return commitMutation(database, {
    actorId, request, body,
    authorizeEntry: authorizeActiveEntry(actorId),
    targets: (tx) => commentLocks(tx, commentId),
    async authorizeReplay({ tx }, { resource }) {
      if (resource.type !== "channel_comment" || resource.id !== commentId) throw new ApiError("NOT_FOUND");
      await requireOwnComment(tx);
    },
    async execute({ tx, now, requireLockedUsers }) {
      const comment = await requireOwnComment(tx);
      if (comment.deletedAt) throw new ApiError("NOT_FOUND");
      assertExpectedVersion(comment.version, body.expectedVersion);
      const target = { kind: "channel_comment" as const, channelCommentId: commentId };
      await preserveEvidence(tx, { targets: [target] });
      const version = comment.version + 1;
      await tx.update(channelComments).set({ deletedAt: now, version }).where(eq(channelComments.id, commentId));
      await handoffCasesOfDeletedTarget({ tx, requireLockedUsers }, { target });
      return { status: 200, resource: { type: "channel_comment", id: commentId }, version, state: "deleted" };
    },
  });
}

/**
 * API-CH-09：匿名の記号の確保（CH-02）。書き込みと同じ条件（プロフィール公開中・チャンネルが公開中）で、
 * 学校管理者は不可。初回・確保済みとも 200 で、記号の値は応答に含めない。書き込み・通知・last_commented_at の
 * 更新は起こさない。
 */
export function reserveAlias(
  database: Database, actorId: string, request: MutationRequest, channelId: string,
  body: z.output<typeof aliasReservationSchema>,
) {
  async function authorize(tx: AccessReader) {
    const viewer = requireActive(await loadAccessState(tx, actorId));
    requireProfileWritable(viewer);
    if (viewer.roles.schoolManager) throw new ApiError("FORBIDDEN");
    return requireWritableChannel(tx, channelId);
  }
  return commitMutation(database, {
    actorId, request, body,
    authorizeEntry: authorizeActiveEntry(actorId, { profileWritable: true }),
    targets: async () => [channelLock([channelId])],
    async authorizeReplay({ tx }, { resource }) {
      if (resource.type !== "channel_alias" || resource.id !== channelId) throw new ApiError("NOT_FOUND");
      await authorize(tx);
    },
    async execute({ tx, now }) {
      await authorize(tx);
      await ensureAlias(tx, channelId, actorId, now);
      return { status: 200, resource: { type: "channel_alias", id: channelId }, version: null, state: "reserved" };
    },
  });
}

type VisibilityTarget = { type: "channel" | "channel_comment"; id: string };

async function readVisibilityTarget(tx: AccessReader, target: VisibilityTarget) {
  if (target.type === "channel") {
    const [channel] = await readChannel(tx, target.id);
    if (!channel) return null;
    return {
      writerId: channel.creatorId, builtin: channel.builtinCode !== null, version: channel.version,
      hidden: channel.forcedHiddenAt !== null, deleted: channel.deletedAt !== null,
    };
  }
  const [comment] = await tx.select({
    authorId: channelComments.authorId, version: channelComments.version, forcedHiddenAt: channelComments.forcedHiddenAt,
    deletedAt: channelComments.deletedAt, parentDeletedAt: channels.deletedAt,
  }).from(channelComments).innerJoin(channels, eq(channels.id, channelComments.channelId))
    .where(eq(channelComments.id, target.id));
  if (!comment) return null;
  return {
    writerId: comment.authorId, builtin: false, version: comment.version, hidden: comment.forcedHiddenAt !== null,
    deleted: comment.deletedAt !== null || comment.parentDeletedAt !== null,
  };
}

/**
 * API-ACH-01・02：チャンネル・コメントの強制非表示・復元（CH-02／AD-09）。Q&A の非表示と同じ判定・記録。
 * 作成者・書き手がアプリ管理者なら学校管理者だけ（匿名の書き込みも実際の書き手で判定する）。既定のチャンネルと
 * 削除済みは対象外。非表示の前に証拠を保全し、監査ログと本人への通知（匿名でも実際の書き手へ）を同じ更新で確定する。
 */
export function changeChannelVisibility(
  database: Database, actorId: string, target: VisibilityTarget, input: z.output<typeof qaVisibilitySchema>,
  request: MutationRequest,
) {
  const sourceCaseId = input.sourceCaseId;
  const state = input.visibility;

  async function authorize(context: LockedContext, replay: boolean) {
    const { tx, now } = context;
    const current = await readVisibilityTarget(tx, target);
    if (!current || current.builtin || current.writerId === null || current.deleted) throw new ApiError("NOT_FOUND");
    const { actor } = await requireAdminForLockedTarget(context, actorId, current.writerId);
    if (sourceCaseId !== undefined) await requireChannelMeasureCase(tx, { actor, caseId: sourceCaseId, target, now, replay });
    return { ...current, writerId: current.writerId };
  }

  return commitMutation(database, {
    actorId, request, body: input,
    authorizeEntry: authorizeAdminEntry(actorId, "any"),
    async resolveUserIds(tx) {
      const current = await readVisibilityTarget(tx, target);
      return current?.writerId ? [current.writerId] : [];
    },
    async targets(tx) {
      return [
        ...(target.type === "channel" ? [channelLock([target.id])] : await commentLocks(tx, target.id)),
        { stage: "case", table: reportCases, idColumn: reportCases.id, ids: sourceCaseId ? [sourceCaseId] : [] },
      ];
    },
    async authorizeReplay(context, { resource }) {
      if (resource.type !== target.type || resource.id !== target.id) throw new ApiError("NOT_FOUND");
      await authorize(context, true);
    },
    async execute(context) {
      const { tx, now } = context;
      const current = await authorize(context, false);
      assertExpectedVersion(current.version, input.expectedVersion);
      const previous = current.hidden ? "hidden" : "public";
      if (previous === state) throw new ApiError("STATE_CONFLICT");

      const evidenceTarget: EvidenceTarget = target.type === "channel"
        ? { kind: "channel", channelId: target.id } : { kind: "channel_comment", channelCommentId: target.id };
      if (state === "hidden") await preserveEvidence(tx, { targets: [evidenceTarget] });
      const version = current.version + 1;
      const forcedHiddenAt = state === "hidden" ? now : null;
      if (target.type === "channel") {
        await tx.update(channels).set({ forcedHiddenAt, version, updatedAt: now }).where(eq(channels.id, target.id));
      } else {
        await tx.update(channelComments).set({ forcedHiddenAt, version }).where(eq(channelComments.id, target.id));
      }

      if (sourceCaseId !== undefined) await recordCaseMeasure(tx, {
        caseId: sourceCaseId, actorId,
        measure: state === "hidden"
          ? { actionType: "channel_hidden", before: { publicationState: "public" }, after: { publicationState: "hidden" } }
          : { actionType: "channel_restored", before: { publicationState: "hidden" }, after: { publicationState: "public" } },
      });
      const auditLogId = await recordAuditLog(tx, {
        actorId, targetId: target.id, at: now,
        action: `${target.type}.${state === "hidden" ? "hidden" : "restored"}`,
        before: { publicationState: previous, version: current.version },
        after: { publicationState: state, version },
        publicReason: input.reason,
      });
      if (state === "hidden") {
        if (input.reason === null) throw new Error("チャンネルの非表示には本人向け理由が必要です。");
        await recordNotification(context, {
          recipientId: current.writerId, actorId, at: now,
          subject: target.type === "channel"
            ? { kind: "channel_hidden", channelId: target.id, auditLogId, publicReason: input.reason }
            : { kind: "channel_hidden", channelCommentId: target.id, auditLogId, publicReason: input.reason },
        });
      }
      return { status: 200, resource: target, version, state };
    },
  });
}
