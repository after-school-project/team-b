import { sql, type SQLWrapper } from "drizzle-orm";
import {
  boolean, check, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";
import { communityUsers, qaCategories } from "./schema";

const timestampWithZone = (name: string) => timestamp(name, { withTimezone: true });

function recordDates() {
  return {
    createdAt: timestampWithZone("created_at").notNull().defaultNow(),
    updatedAt: timestampWithZone("updated_at").notNull().defaultNow(),
  };
}

function requestFields() {
  return {
    revisionId: uuid("revision_id").notNull(),
    requestKind: text("request_kind", { enum: ["new", "edit"] }).notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected", "withdrawn"] }).notNull().default("pending"),
    submittedAt: timestampWithZone("submitted_at").notNull().defaultNow(),
    reviewerId: text("reviewer_id").references(() => communityUsers.userId),
    decisionReason: text("decision_reason"),
    decidedAt: timestampWithZone("decided_at"),
    withdrawalReason: text("withdrawal_reason"),
    version: integer("version").notNull().default(1),
  };
}

function requestConstraints(prefix: string, table: Record<"requestKind" | "status" | "version", SQLWrapper>) {
  return [
    check(`${prefix}_kind`, sql`${table.requestKind} IN ('new', 'edit')`),
    check(`${prefix}_status`, sql`${table.status} IN ('pending', 'approved', 'rejected', 'withdrawn')`),
    check(`${prefix}_version`, sql`${table.version} > 0`),
  ];
}

export const qaQuestions = pgTable("qa_questions", {
  id: uuid("id").primaryKey().defaultRandom(),
  authorId: text("author_id").notNull().references(() => communityUsers.userId),
  categoryId: uuid("category_id").notNull().references(() => qaCategories.id),
  title: text("title").notNull(),
  bodyMarkdown: text("body_markdown").notNull(),
  resolution: text("resolution", { enum: ["open", "resolved"] }).notNull().default("open"),
  forcedHiddenAt: timestampWithZone("forced_hidden_at"),
  deletedAt: timestampWithZone("deleted_at"),
  authorLabel: text("author_label").notNull(),
  version: integer("version").notNull().default(1),
  ...recordDates(),
}, (table) => [
  check("qa_questions_resolution", sql`${table.resolution} IN ('open', 'resolved')`),
  check("qa_questions_version", sql`${table.version} > 0`),
  index("qa_questions_category_date").on(table.categoryId, table.createdAt, table.id),
  index("qa_questions_author_date").on(table.authorId, table.createdAt, table.id),
  index("qa_questions_public_date").on(table.createdAt, table.id)
    .where(sql`${table.deletedAt} IS NULL AND ${table.forcedHiddenAt} IS NULL`),
]);

export const qaResponses = pgTable("qa_responses", {
  id: uuid("id").primaryKey().defaultRandom(),
  questionId: uuid("question_id").notNull().references(() => qaQuestions.id),
  authorId: text("author_id").notNull().references(() => communityUsers.userId),
  kind: text("kind", { enum: ["answer", "comment", "reply"] }).notNull(),
  parentResponseId: uuid("parent_response_id"),
  bodyMarkdown: text("body_markdown").notNull(),
  forcedHiddenAt: timestampWithZone("forced_hidden_at"),
  deletedAt: timestampWithZone("deleted_at"),
  authorLabel: text("author_label").notNull(),
  version: integer("version").notNull().default(1),
  ...recordDates(),
}, (table) => [
  unique("qa_responses_id_question").on(table.id, table.questionId),
  foreignKey({
    name: "qa_responses_parent_question_fk",
    columns: [table.parentResponseId, table.questionId],
    foreignColumns: [table.id, table.questionId],
  }),
  check("qa_responses_parent_kind", sql`
    (${table.kind} = 'answer' AND ${table.parentResponseId} IS NULL)
    OR ${table.kind} = 'comment'
    OR (${table.kind} = 'reply' AND ${table.parentResponseId} IS NOT NULL)
  `),
  check("qa_responses_parent_not_self", sql`${table.parentResponseId} <> ${table.id}`),
  check("qa_responses_version", sql`${table.version} > 0`),
  index("qa_responses_question_date").on(table.questionId, table.createdAt, table.id),
  index("qa_responses_parent").on(table.parentResponseId, table.questionId),
  index("qa_responses_author_date").on(table.authorId, table.createdAt, table.id),
]);

export const notices = pgTable("notices", {
  id: uuid("id").primaryKey().defaultRandom(),
  authorId: text("author_id").notNull().references(() => communityUsers.userId),
  originKind: text("origin_kind", { enum: ["school", "alumni"] }).notNull(),
  publicRevisionId: uuid("public_revision_id"),
  firstPublishedAt: timestampWithZone("first_published_at"),
  forcedHiddenAt: timestampWithZone("forced_hidden_at"),
  deletedAt: timestampWithZone("deleted_at"),
  version: integer("version").notNull().default(1),
  ...recordDates(),
}, (table): PgTableExtraConfigValue[] => [
  foreignKey({
    name: "notices_public_revision_fk",
    columns: [table.id, table.publicRevisionId],
    foreignColumns: [noticeRevisions.noticeId, noticeRevisions.id],
  }),
  check("notices_origin", sql`${table.originKind} IN ('school', 'alumni')`),
  check("notices_version", sql`${table.version} > 0`),
  index("notices_author_date").on(table.authorId, table.updatedAt, table.id),
  index("notices_public_date").on(table.firstPublishedAt, table.id)
    .where(sql`${table.publicRevisionId} IS NOT NULL AND ${table.deletedAt} IS NULL AND ${table.forcedHiddenAt} IS NULL`),
]);

export const noticeRevisions = pgTable("notice_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  noticeId: uuid("notice_id").notNull().references(() => notices.id),
  revisionNo: integer("revision_no").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  categoryCode: text("category_code").notNull(),
  createdAt: timestampWithZone("created_at").notNull().defaultNow(),
}, (table) => [
  unique("notice_revisions_number").on(table.noticeId, table.revisionNo),
  unique("notice_revisions_notice_id").on(table.noticeId, table.id),
  check("notice_revisions_positive_number", sql`${table.revisionNo} > 0`),
]);

export const noticeRequests = pgTable("notice_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  noticeId: uuid("notice_id").notNull().references(() => notices.id),
  ...requestFields(),
}, (table): PgTableExtraConfigValue[] => [
  foreignKey({
    name: "notice_requests_revision_fk",
    columns: [table.noticeId, table.revisionId],
    foreignColumns: [noticeRevisions.noticeId, noticeRevisions.id],
  }),
  uniqueIndex("notice_requests_one_pending").on(table.noticeId).where(sql`${table.status} = 'pending'`),
  index("notice_requests_status_date").on(table.status, table.submittedAt, table.id),
  index("notice_requests_notice_date").on(table.noticeId, table.submittedAt, table.id),
  ...requestConstraints("notice_requests", table),
]);

export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  authorId: text("author_id").notNull().references(() => communityUsers.userId),
  originKind: text("origin_kind", { enum: ["staff", "student", "alumni"] }).notNull(),
  publicRevisionId: uuid("public_revision_id"),
  firstPublishedAt: timestampWithZone("first_published_at"),
  cancelledAt: timestampWithZone("cancelled_at"),
  cancellationReason: text("cancellation_reason"),
  forcedHiddenAt: timestampWithZone("forced_hidden_at"),
  version: integer("version").notNull().default(1),
  ...recordDates(),
}, (table): PgTableExtraConfigValue[] => [
  foreignKey({
    name: "events_public_revision_fk",
    columns: [table.id, table.publicRevisionId],
    foreignColumns: [eventRevisions.eventId, eventRevisions.id],
  }),
  check("events_origin", sql`${table.originKind} IN ('staff', 'student', 'alumni')`),
  check("events_version", sql`${table.version} > 0`),
  index("events_author_date").on(table.authorId, table.updatedAt, table.id),
  index("events_public_date").on(table.firstPublishedAt, table.id)
    .where(sql`${table.publicRevisionId} IS NOT NULL AND ${table.forcedHiddenAt} IS NULL`),
]);

export const eventRevisions = pgTable("event_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id),
  revisionNo: integer("revision_no").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  startsAt: timestampWithZone("starts_at").notNull(),
  endsAt: timestampWithZone("ends_at"),
  format: text("format", { enum: ["in_person", "online", "hybrid"] }).notNull(),
  venue: text("venue"),
  participationInfo: text("participation_info"),
  externalUrl: text("external_url"),
  createdAt: timestampWithZone("created_at").notNull().defaultNow(),
}, (table) => [
  unique("event_revisions_number").on(table.eventId, table.revisionNo),
  unique("event_revisions_event_id").on(table.eventId, table.id),
  check("event_revisions_positive_number", sql`${table.revisionNo} > 0`),
  check("event_revisions_date_order", sql`${table.endsAt} IS NULL OR ${table.endsAt} > ${table.startsAt}`),
  check("event_revisions_format", sql`${table.format} IN ('in_person', 'online', 'hybrid')`),
  index("event_revisions_start_date").on(table.startsAt, table.id),
]);

export const eventRequests = pgTable("event_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id),
  ...requestFields(),
}, (table): PgTableExtraConfigValue[] => [
  foreignKey({
    name: "event_requests_revision_fk",
    columns: [table.eventId, table.revisionId],
    foreignColumns: [eventRevisions.eventId, eventRevisions.id],
  }),
  uniqueIndex("event_requests_one_pending").on(table.eventId).where(sql`${table.status} = 'pending'`),
  index("event_requests_status_date").on(table.status, table.submittedAt, table.id),
  index("event_requests_event_date").on(table.eventId, table.submittedAt, table.id),
  check("event_requests_rejection_reason", sql`
    ${table.status} <> 'rejected' OR coalesce(btrim(${table.decisionReason}), '') <> ''
  `),
  ...requestConstraints("event_requests", table),
]);

/** 既定のチャンネルのコード（DB・ER設計書 4.1節）。マイグレーションで4件を投入する。 */
export const builtinChannelCodes = ["chat", "articles", "certifications", "job_hunting"] as const;

/**
 * チャンネル（DB・ER設計書 4.1節）。既定のチャンネルは builtin_code を持ち、作成者を持たず、非表示・削除しない。
 * 匿名で作成したチャンネルも、実際の作成者を creator_id に保存する（一般利用者向けの取得では返さない）。
 */
export const channels = pgTable("channels", {
  id: uuid("id").primaryKey().defaultRandom(),
  builtinCode: text("builtin_code", { enum: builtinChannelCodes }),
  creatorId: text("creator_id").references(() => communityUsers.userId),
  creatorAnonymous: boolean("creator_anonymous").notNull().default(false),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull(),
  description: text("description"),
  lastCommentedAt: timestampWithZone("last_commented_at"),
  forcedHiddenAt: timestampWithZone("forced_hidden_at"),
  deletedAt: timestampWithZone("deleted_at"),
  version: integer("version").notNull().default(1),
  ...recordDates(),
}, (table) => [
  unique("channels_builtin_code").on(table.builtinCode),
  uniqueIndex("channels_active_name_key").on(table.nameKey).where(sql`${table.deletedAt} IS NULL`),
  check("channels_builtin_code_value", sql`${table.builtinCode} IN ('chat', 'articles', 'certifications', 'job_hunting')`),
  check("channels_creator", sql`
    (${table.builtinCode} IS NOT NULL AND ${table.creatorId} IS NULL AND NOT ${table.creatorAnonymous}
      AND ${table.forcedHiddenAt} IS NULL AND ${table.deletedAt} IS NULL)
    OR (${table.builtinCode} IS NULL AND ${table.creatorId} IS NOT NULL)
  `),
  check("channels_name", sql`char_length(${table.name}) BETWEEN 1 AND 20 AND ${table.name} !~ '[\\r\\n]'`),
  check("channels_name_key", sql`char_length(${table.nameKey}) > 0`),
  check("channels_description", sql`
    ${table.description} IS NULL OR (char_length(${table.description}) BETWEEN 1 AND 100 AND ${table.description} !~ '[\\r\\n]')
  `),
  check("channels_version", sql`${table.version} > 0`),
  index("channels_public_activity").on(sql`coalesce(${table.lastCommentedAt}, ${table.createdAt})`, table.id)
    .where(sql`${table.deletedAt} IS NULL AND ${table.forcedHiddenAt} IS NULL`),
  index("channels_creator").on(table.creatorId),
]);

/** チャンネルのコメント。編集・返信がないため updated_at と親参照を持たない（DB・ER設計書 4.1節）。 */
export const channelComments = pgTable("channel_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  channelId: uuid("channel_id").notNull().references(() => channels.id),
  authorId: text("author_id").notNull().references(() => communityUsers.userId),
  anonymous: boolean("anonymous").notNull().default(false),
  body: text("body").notNull(),
  forcedHiddenAt: timestampWithZone("forced_hidden_at"),
  deletedAt: timestampWithZone("deleted_at"),
  version: integer("version").notNull().default(1),
  createdAt: timestampWithZone("created_at").notNull().defaultNow(),
}, (table) => [
  check("channel_comments_body", sql`char_length(${table.body}) <= 500 AND ${table.body} ~ '[^[:space:]]'`),
  check("channel_comments_version", sql`${table.version} > 0`),
  index("channel_comments_channel_date").on(table.channelId, table.createdAt, table.id),
  index("channel_comments_author").on(table.authorId),
]);

/**
 * 匿名の記号。チャンネルごと・人ごとに1つ。乱数で生成して保存し、利用者IDや時刻から計算しない（DB・ER設計書 4.1節）。
 * 行があることは匿名で書いたことを意味しない（送信前の確保だけの場合がある）。
 */
export const channelAliases = pgTable("channel_aliases", {
  channelId: uuid("channel_id").notNull().references(() => channels.id),
  userId: text("user_id").notNull().references(() => communityUsers.userId),
  alias: text("alias").notNull(),
  createdAt: timestampWithZone("created_at").notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.channelId, table.userId] }),
  unique("channel_aliases_channel_alias").on(table.channelId, table.alias),
  unique("channel_aliases_user_alias").on(table.userId, table.alias),
  check("channel_aliases_alias", sql`${table.alias} ~ '^[0-9a-f]{4}$'`),
]);
