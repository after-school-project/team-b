CREATE TABLE "channel_aliases" (
	"channel_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"alias" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_aliases_channel_id_user_id_pk" PRIMARY KEY("channel_id","user_id"),
	CONSTRAINT "channel_aliases_channel_alias" UNIQUE("channel_id","alias"),
	CONSTRAINT "channel_aliases_user_alias" UNIQUE("user_id","alias"),
	CONSTRAINT "channel_aliases_alias" CHECK ("channel_aliases"."alias" ~ '^[0-9a-f]{4}$')
);
--> statement-breakpoint
CREATE TABLE "channel_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"author_id" text NOT NULL,
	"anonymous" boolean DEFAULT false NOT NULL,
	"body" text NOT NULL,
	"forced_hidden_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_comments_body" CHECK (char_length("channel_comments"."body") <= 500 AND "channel_comments"."body" ~ '[^[:space:]]'),
	CONSTRAINT "channel_comments_version" CHECK ("channel_comments"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"builtin_code" text,
	"creator_id" text,
	"creator_anonymous" boolean DEFAULT false NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"description" text,
	"last_commented_at" timestamp with time zone,
	"forced_hidden_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channels_builtin_code" UNIQUE("builtin_code"),
	CONSTRAINT "channels_builtin_code_value" CHECK ("channels"."builtin_code" IN ('chat', 'articles', 'certifications', 'job_hunting')),
	CONSTRAINT "channels_creator" CHECK (
    ("channels"."builtin_code" IS NOT NULL AND "channels"."creator_id" IS NULL AND NOT "channels"."creator_anonymous"
      AND "channels"."forced_hidden_at" IS NULL AND "channels"."deleted_at" IS NULL)
    OR ("channels"."builtin_code" IS NULL AND "channels"."creator_id" IS NOT NULL)
  ),
	CONSTRAINT "channels_name" CHECK (char_length("channels"."name") BETWEEN 1 AND 20 AND "channels"."name" !~ '[\r\n]'),
	CONSTRAINT "channels_name_key" CHECK (char_length("channels"."name_key") > 0),
	CONSTRAINT "channels_description" CHECK (
    "channels"."description" IS NULL OR (char_length("channels"."description") BETWEEN 1 AND 100 AND "channels"."description" !~ '[\r\n]')
  ),
	CONSTRAINT "channels_version" CHECK ("channels"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_reference";--> statement-breakpoint
ALTER TABLE "report_targets" DROP CONSTRAINT "report_targets_reference";--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "channel_comment_id" uuid;--> statement-breakpoint
ALTER TABLE "report_targets" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "report_targets" ADD COLUMN "channel_comment_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_aliases" ADD CONSTRAINT "channel_aliases_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_aliases" ADD CONSTRAINT "channel_aliases_user_id_community_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."community_users"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_comments" ADD CONSTRAINT "channel_comments_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_comments" ADD CONSTRAINT "channel_comments_author_id_community_users_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."community_users"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_creator_id_community_users_user_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."community_users"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_comments_channel_date" ON "channel_comments" USING btree ("channel_id","created_at","id");--> statement-breakpoint
CREATE INDEX "channel_comments_author" ON "channel_comments" USING btree ("author_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channels_active_name_key" ON "channels" USING btree ("name_key") WHERE "channels"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "channels_public_activity" ON "channels" USING btree (coalesce("last_commented_at", "created_at"),"id") WHERE "channels"."deleted_at" IS NULL AND "channels"."forced_hidden_at" IS NULL;--> statement-breakpoint
CREATE INDEX "channels_creator" ON "channels" USING btree ("creator_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_channel_comment_id_channel_comments_id_fk" FOREIGN KEY ("channel_comment_id") REFERENCES "public"."channel_comments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_targets" ADD CONSTRAINT "report_targets_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_targets" ADD CONSTRAINT "report_targets_channel_comment_id_channel_comments_id_fk" FOREIGN KEY ("channel_comment_id") REFERENCES "public"."channel_comments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_targets" ADD CONSTRAINT "report_targets_channel" UNIQUE("channel_id");--> statement-breakpoint
ALTER TABLE "report_targets" ADD CONSTRAINT "report_targets_channel_comment" UNIQUE("channel_comment_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_reference" CHECK (
    num_nonnulls("notifications"."qa_question_id", "notifications"."qa_response_id", "notifications"."notice_request_id",
      "notifications"."event_request_id", "notifications"."profile_review_id", "notifications"."profile_user_id",
      "notifications"."channel_id", "notifications"."channel_comment_id") = 1
    AND (
      ("notifications"."kind" IN ('qa_answer_created', 'qa_comment_created', 'qa_reply_created') AND "notifications"."qa_response_id" IS NOT NULL)
      OR ("notifications"."kind" = 'qa_hidden' AND ("notifications"."qa_question_id" IS NOT NULL OR "notifications"."qa_response_id" IS NOT NULL))
      OR ("notifications"."kind" IN ('notice_review_requested', 'notice_review_decided') AND "notifications"."notice_request_id" IS NOT NULL)
      OR ("notifications"."kind" IN ('event_review_requested', 'event_review_decided') AND "notifications"."event_request_id" IS NOT NULL)
      OR ("notifications"."kind" = 'profile_review_decided' AND "notifications"."profile_review_id" IS NOT NULL)
      OR ("notifications"."kind" = 'profile_hidden' AND "notifications"."profile_user_id" IS NOT NULL)
      OR ("notifications"."kind" = 'channel_hidden' AND ("notifications"."channel_id" IS NOT NULL OR "notifications"."channel_comment_id" IS NOT NULL))
    )
  );--> statement-breakpoint
ALTER TABLE "report_targets" ADD CONSTRAINT "report_targets_reference" CHECK (
    num_nonnulls("report_targets"."subject_user_id", "report_targets"."question_id", "report_targets"."response_id",
      "report_targets"."channel_id", "report_targets"."channel_comment_id") = 1
    AND (
      ("report_targets"."kind" IN ('account', 'profile') AND "report_targets"."subject_user_id" IS NOT NULL)
      OR ("report_targets"."kind" = 'question' AND "report_targets"."question_id" IS NOT NULL)
      OR ("report_targets"."kind" = 'response' AND "report_targets"."response_id" IS NOT NULL)
      OR ("report_targets"."kind" = 'channel' AND "report_targets"."channel_id" IS NOT NULL)
      OR ("report_targets"."kind" = 'channel_comment' AND "report_targets"."channel_comment_id" IS NOT NULL)
    )
  );--> statement-breakpoint
-- 既定のチャンネル4件（DB・ER設計書 4.1節、MVP要件 CH-02）。作成者を持たず、非表示・削除しない。
-- name_key は NFKC正規化・前後空白除去・英字の小文字化をした名前（日本語のためnameと同じ値）。
INSERT INTO "channels" ("builtin_code", "name", "name_key") VALUES
  ('chat', '雑談', '雑談'),
  ('articles', '記事共有', '記事共有'),
  ('certifications', '資格関連', '資格関連'),
  ('job_hunting', '就活情報', '就活情報')
ON CONFLICT ("builtin_code") DO NOTHING;
