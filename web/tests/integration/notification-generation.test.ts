import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { seedDevelopmentData } from "../../scripts/development-seed";
import { migrateDatabase } from "../../scripts/lib/database-management";
import { endPool, isolatedDatabase } from "./isolated-database";

/**
 * 通知の生成の結合確認（#17 ①、AC-01・AC-02）。各機能（#8・#9・#12・#14）の実際の Route Handler を実セッションで呼び、
 * #47 の共通処理が記録した通知を、DB・ER設計書 §5「通知の生成」の10種類すべてについて確認する。
 *
 * - 宛先・件数・種類・対象参照・event_key・定型文と本人向けの理由が設計どおりであること。
 * - 対象の題名・本文を通知に保存しないこと（AC-02）。
 * - 業務操作と同じトランザクションで保存されること：通知の作成時刻が操作の確定時刻と一致し、通知の保存に失敗すると
 *   業務操作も操作記録も残らず、同じ再送キーで再試行できること（AC-01）。
 * - 同じ再送キーの再送では通知を重複して作らないこと（AC-01）。
 */

const origin = "https://school.example";
/** 対象の題名・本文に入れる文字列。通知に保存されていないことを確かめる。 */
const secret = `通知生成の秘密-${randomUUID()}`;
const reason = "本人向けの理由です。";
const reviewers = ["poc_school", "poc_s_mgr", "poc_a_mgr", "poc_staff_mgr"];
const day = 24 * 60 * 60 * 1_000;
const jstOffset = 9 * 60 * 60 * 1_000;

type Kind =
  | "qa_answer_created" | "qa_comment_created" | "qa_reply_created" | "qa_hidden"
  | "notice_review_requested" | "notice_review_decided" | "event_review_requested" | "event_review_decided"
  | "profile_review_decided" | "profile_hidden";

let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;
let routes: Awaited<ReturnType<typeof loadRoutes>>;
let ipCounter = 0;
const ids = new Map<string, string>();
const cookies = new Map<string, string>();

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

async function loadRoutes() {
  return {
    responses: await import("../../src/app/api/v1/questions/[questionId]/responses/route"),
    questionVisibility: await import("../../src/app/api/v1/admin/questions/[questionId]/visibility/route"),
    responseVisibility: await import("../../src/app/api/v1/admin/responses/[responseId]/visibility/route"),
    notices: await import("../../src/app/api/v1/notices/route"),
    noticeDecision: await import("../../src/app/api/v1/admin/notice-requests/[requestId]/decision/route"),
    events: await import("../../src/app/api/v1/events/route"),
    eventDecision: await import("../../src/app/api/v1/admin/event-requests/[requestId]/decision/route"),
    profileDecision: await import("../../src/app/api/v1/admin/profile-reviews/[reviewId]/decision/route"),
    profileHiding: await import("../../src/app/api/v1/admin/users/[userId]/profile-hiding/route"),
  };
}

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString(), max: 5 });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-notification-generation-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  credentials = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8"));
  const { rows } = await target.client.query<{ id: string; username: string }>('SELECT id, username FROM "user" WHERE username IS NOT NULL');
  for (const { id, username } of rows) ids.set(username, id);
  routes = await loadRoutes();
});

afterEach(async () => {
  // プロフィールの非表示・再公開審査で変えた公開状態を戻し、ほかのケースの投稿・申請に影響させない。
  await target.client.query(
    "UPDATE community_users SET profile_state = 'public' WHERE user_id = ANY($1::text[])", [[id("poc_s001"), id("poc_s002")]]);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await endPool(pool);
  if (credentialsDir) await rm(credentialsDir, { recursive: true, force: true });
  await target?.dispose();
});

function id(username: string): string {
  const value = ids.get(username);
  if (!value) throw new Error(`${username} がありません`);
  return value;
}

async function cookieFor(username: string) {
  const cached = cookies.get(username);
  if (cached) return cached;
  const { POST } = await import("../../src/app/api/auth/[...auth]/route");
  const response = await POST(new Request(origin + "/api/auth/sign-in/username", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": `203.0.113.${++ipCounter}` },
    body: JSON.stringify({ username, password: credentials[username] }),
  }));
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie()
    .find((value) => value.startsWith("__Secure-better-auth.session_token="))!.split(";", 1)[0];
  cookies.set(username, cookie);
  return cookie;
}

type Result = {
  status: number; text: string;
  body: {
    data?: { resource?: { type: string; id: string }; version?: number | null; state?: string; committedAt?: string };
    error?: { code: string };
    meta: { replayed?: true };
  };
};

async function post<Params>(
  route: { POST: (request: Request, context: { params: Promise<Params> }) => Promise<Response> },
  path: string, actor: string, body: unknown, key: string, params: Params,
): Promise<Result> {
  const response = await route.POST(new Request(origin + path, {
    method: "POST",
    headers: {
      Cookie: await cookieFor(actor), Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
  }), { params: Promise.resolve(params) });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) as Result["body"] };
}

function jstDayStart(offsetDays: number) {
  const jstDay = Math.floor((Date.now() + jstOffset) / day);
  return new Date((jstDay + offsetDays) * day - jstOffset).toISOString();
}

// ---- 前提データ ----

async function addQuestion(author = "poc_s001"): Promise<string> {
  const { rows: [row] } = await target.client.query<{ id: string }>(`
    INSERT INTO qa_questions (author_id, category_id, title, body_markdown, author_label)
    VALUES ($1, (SELECT id FROM qa_categories WHERE code = 'learning'), $2, $3, '投稿時の表示名') RETURNING id
  `, [id(author), `題名 ${secret}`, `本文 ${secret}`]);
  return row.id;
}

async function addResponse(questionId: string, author: string, kind: "answer" | "comment", parent: string | null = null) {
  const { rows: [row] } = await target.client.query<{ id: string }>(`
    INSERT INTO qa_responses (question_id, author_id, kind, parent_response_id, body_markdown, author_label)
    VALUES ($1, $2, $3, $4, $5, '投稿時の表示名') RETURNING id
  `, [questionId, id(author), kind, parent, `本文 ${secret}`]);
  return row.id;
}

const noticeContent = () => ({ title: `題名 ${secret}`, body: `本文 ${secret}`, categoryCode: "general" });

const eventContent = () => ({
  title: `題名 ${secret}`,
  description: `概要 ${secret}`,
  startsAt: new Date(Date.parse(jstDayStart(7)) + 10 * 60 * 60 * 1_000).toISOString(),
  endsAt: null,
  format: "in_person",
  venue: "体育館",
  participationInfo: null,
  externalUrl: null,
});

/** 卒業生のお知らせ申請を API で作り、申請IDを返す。 */
async function noticeRequest(applicant = "poc_a001"): Promise<string> {
  const created = await post(routes.notices, "/api/v1/notices", applicant, noticeContent(), randomUUID(), {});
  expect(created.status, created.text).toBe(201);
  return created.body.data!.resource!.id;
}

/** 在校生のイベント申請を API で作り、申請IDを返す。 */
async function eventRequest(applicant = "poc_s001"): Promise<string> {
  const created = await post(routes.events, "/api/v1/events", applicant, eventContent(), randomUUID(), {});
  expect(created.status, created.text).toBe(201);
  return created.body.data!.resource!.id;
}

/** 非表示中の本人の再公開申請を作る（本人の現在版を対象にする）。 */
async function profileReview(username: string): Promise<string> {
  await target.client.query("UPDATE community_users SET profile_state = 'hidden' WHERE user_id = $1", [id(username)]);
  const { rows: [row] } = await target.client.query<{ id: string }>(`
    INSERT INTO profile_reviews (user_id, revision_id, submitted_at)
    SELECT user_id, current_revision_id, now() FROM profiles WHERE user_id = $1 RETURNING id
  `, [id(username)]);
  return row.id;
}

async function one<T>(sql: string, values: unknown[]): Promise<T> {
  const { rows } = await target.client.query(sql, values);
  expect(rows).toHaveLength(1);
  return rows[0] as T;
}

// ---- ケース ----

type Reference = "qa_question_id" | "qa_response_id" | "notice_request_id" | "event_request_id" | "profile_review_id" | "profile_user_id";

type Prepared = {
  act: (key: string) => Promise<Result>;
  /** 宛先のユーザー名。 */
  recipients: string[];
  reference: Reference;
  targetId: string;
  message: string;
  /** 契機IDが監査ログのIDになる（非表示）。それ以外は対象IDと同じ。 */
  auditTrigger?: boolean;
  /** 業務操作の結果として変わる状態。通知の保存に失敗したときに変わっていないことを確かめる。 */
  observe: () => Promise<unknown>;
};

type Scenario = { name: string; kind: Kind; prepare: () => Promise<Prepared> };

const responseCount = (questionId: string) => one<{ count: number }>(
  "SELECT count(*)::int AS count FROM qa_responses WHERE question_id = $1", [questionId]);

function qaCreation(kind: "qa_answer_created" | "qa_comment_created" | "qa_reply_created"): Scenario {
  const names = { qa_answer_created: "回答", qa_comment_created: "コメント", qa_reply_created: "返信" };
  return {
    name: `Q&Aの${names[kind]}を作成すると、${kind === "qa_answer_created" ? "質問者" : "直接の親の投稿者"}へ通知する`,
    kind,
    async prepare() {
      const questionId = await addQuestion("poc_s001");
      const answerId = await addResponse(questionId, "poc_a001", "answer");
      const commentId = await addResponse(questionId, "poc_s002", "comment", answerId);
      const [actor, body, recipient] = {
        qa_answer_created: ["poc_a001", { kind: "answer", bodyMarkdown: `回答 ${secret}` }, "poc_s001"],
        qa_comment_created: ["poc_s002", { kind: "comment", parentResponseId: answerId, bodyMarkdown: `コメント ${secret}` }, "poc_a001"],
        qa_reply_created: ["poc_staff", { kind: "reply", parentResponseId: commentId, bodyMarkdown: `返信 ${secret}` }, "poc_s002"],
      }[kind] as [string, object, string];
      const prepared: Prepared = {
        act: async (key) => {
          const result = await post(routes.responses, `/api/v1/questions/${questionId}/responses`, actor, body, key, { questionId });
          if (result.body.data?.resource) prepared.targetId = result.body.data.resource.id;
          return result;
        },
        recipients: [recipient],
        reference: "qa_response_id",
        targetId: "",
        message: { qa_answer_created: "質問に回答が付きました。", qa_comment_created: "投稿にコメントが付きました。",
          qa_reply_created: "投稿に返信が付きました。" }[kind],
        observe: () => responseCount(questionId),
      };
      return prepared;
    },
  };
}

const scenarios: Scenario[] = [
  qaCreation("qa_answer_created"),
  qaCreation("qa_comment_created"),
  qaCreation("qa_reply_created"),
  {
    name: "管理者が質問を非表示にすると、投稿者へ理由とともに通知する",
    kind: "qa_hidden",
    async prepare() {
      const questionId = await addQuestion("poc_s001");
      return {
        act: (key) => post(routes.questionVisibility, `/api/v1/admin/questions/${questionId}/visibility`, "poc_school",
          { expectedVersion: 1, visibility: "hidden", reason }, key, { questionId }),
        recipients: ["poc_s001"], reference: "qa_question_id", targetId: questionId, auditTrigger: true,
        message: `投稿が管理者により非表示になりました。\n理由：${reason}`,
        observe: () => one("SELECT version, forced_hidden_at FROM qa_questions WHERE id = $1", [questionId]),
      };
    },
  },
  {
    name: "管理者が回答を非表示にすると、投稿者へ理由とともに通知する",
    kind: "qa_hidden",
    async prepare() {
      const questionId = await addQuestion("poc_s001");
      const responseId = await addResponse(questionId, "poc_a001", "answer");
      return {
        act: (key) => post(routes.responseVisibility, `/api/v1/admin/responses/${responseId}/visibility`, "poc_s_mgr",
          { expectedVersion: 1, visibility: "hidden", reason }, key, { responseId }),
        recipients: ["poc_a001"], reference: "qa_response_id", targetId: responseId, auditTrigger: true,
        message: `投稿が管理者により非表示になりました。\n理由：${reason}`,
        observe: () => one("SELECT version, forced_hidden_at FROM qa_responses WHERE id = $1", [responseId]),
      };
    },
  },
  {
    name: "卒業生（アプリ管理者兼任）がお知らせを申請すると、申請者を除く審査可能な管理者全員へ審査依頼を通知する",
    kind: "notice_review_requested",
    async prepare() {
      // 再送・再試行では初回と同じ本文を送る。
      const content = noticeContent();
      const prepared: Prepared = {
        act: async (key) => {
          const result = await post(routes.notices, "/api/v1/notices", "poc_a_mgr", content, key, {});
          if (result.body.data?.resource) prepared.targetId = result.body.data.resource.id;
          return result;
        },
        recipients: reviewers.filter((name) => name !== "poc_a_mgr"),
        reference: "notice_request_id", targetId: "", message: "お知らせの審査依頼が届きました。",
        observe: () => one("SELECT count(*)::int AS count FROM notice_requests", []),
      };
      return prepared;
    },
  },
  ...(["approve", "reject"] as const).map((decision): Scenario => ({
    name: `お知らせの申請を${decision === "approve" ? "承認" : "却下"}すると、申請者へ結果を通知する`,
    kind: "notice_review_decided",
    async prepare() {
      const requestId = await noticeRequest("poc_a001");
      return {
        act: (key) => post(routes.noticeDecision, `/api/v1/admin/notice-requests/${requestId}/decision`, "poc_s_mgr",
          { expectedVersion: 1, decision, ...decision === "reject" ? { reason } : {} }, key, { requestId }),
        recipients: ["poc_a001"], reference: "notice_request_id", targetId: requestId,
        message: decision === "approve" ? "お知らせの申請が承認されました。" : `お知らせの申請が却下されました。\n理由：${reason}`,
        observe: () => one("SELECT status, version FROM notice_requests WHERE id = $1", [requestId]),
      };
    },
  })),
  {
    name: "在校生がイベントを申請すると、申請者を除く審査可能な管理者全員へ審査依頼を通知する",
    kind: "event_review_requested",
    async prepare() {
      // 開始日時は生成時刻から決まるため、本文は一度だけ作る。再送・再試行で日付の境界をまたいでも同じ入力を送る。
      const content = eventContent();
      const prepared: Prepared = {
        act: async (key) => {
          const result = await post(routes.events, "/api/v1/events", "poc_s001", content, key, {});
          if (result.body.data?.resource) prepared.targetId = result.body.data.resource.id;
          return result;
        },
        recipients: reviewers, reference: "event_request_id", targetId: "", message: "イベントの審査依頼が届きました。",
        observe: () => one("SELECT count(*)::int AS count FROM event_requests", []),
      };
      return prepared;
    },
  },
  ...(["approve", "reject"] as const).map((decision): Scenario => ({
    name: `イベントの申請を${decision === "approve" ? "承認" : "却下"}すると、申請者へ結果を通知する`,
    kind: "event_review_decided",
    async prepare() {
      const requestId = await eventRequest("poc_s001");
      return {
        act: (key) => post(routes.eventDecision, `/api/v1/admin/event-requests/${requestId}/decision`, "poc_school",
          { expectedVersion: 1, decision, ...decision === "reject" ? { reason } : {} }, key, { requestId }),
        recipients: ["poc_s001"], reference: "event_request_id", targetId: requestId,
        message: decision === "approve" ? "イベントの申請が承認されました。" : `イベントの申請が却下されました。\n理由：${reason}`,
        observe: () => one("SELECT status, version FROM event_requests WHERE id = $1", [requestId]),
      };
    },
  })),
  ...(["approve", "reject"] as const).map((decision): Scenario => ({
    name: `プロフィールの再公開を${decision === "approve" ? "承認" : "却下"}すると、本人へ結果を通知する`,
    kind: "profile_review_decided",
    async prepare() {
      const reviewId = await profileReview("poc_s001");
      return {
        act: (key) => post(routes.profileDecision, `/api/v1/admin/profile-reviews/${reviewId}/decision`, "poc_s_mgr",
          { expectedVersion: 1, decision, ...decision === "reject" ? { reason } : {} }, key, { reviewId }),
        recipients: ["poc_s001"], reference: "profile_review_id", targetId: reviewId,
        message: decision === "approve"
          ? "プロフィールの再公開が承認されました。" : `プロフィールの再公開申請が却下されました。\n理由：${reason}`,
        observe: () => one(`
          SELECT r.status, r.version, u.profile_state, u.version AS user_version
          FROM profile_reviews r JOIN community_users u ON u.user_id = r.user_id WHERE r.id = $1
        `, [reviewId]),
      };
    },
  })),
  {
    name: "管理者がプロフィールを非表示にすると、本人へ理由とともに通知する",
    kind: "profile_hidden",
    async prepare() {
      const userId = id("poc_s002");
      const observe = () => one<{ profile_state: string; version: number }>(
        "SELECT profile_state, version FROM community_users WHERE user_id = $1", [userId]);
      const { version } = await observe();
      return {
        act: (key) => post(routes.profileHiding, `/api/v1/admin/users/${userId}/profile-hiding`, "poc_school",
          { expectedVersion: version, reason }, key, { userId }),
        recipients: ["poc_s002"], reference: "profile_user_id", targetId: userId, auditTrigger: true,
        message: `プロフィールが管理者により非表示になりました。\n理由：${reason}`,
        observe,
      };
    },
  },
];

// ---- 検証 ----

type Row = {
  id: string; recipient_id: string; kind: string; event_key: string; public_message: string; read_at: Date | null; created_at: Date;
} & Record<Reference, string | null>;

const references: Reference[] = [
  "qa_question_id", "qa_response_id", "notice_request_id", "event_request_id", "profile_review_id", "profile_user_id",
];

async function notificationIds(): Promise<string[]> {
  const { rows } = await target.client.query<{ id: string }>("SELECT id FROM notifications");
  return rows.map((row) => row.id);
}

async function notificationsSince(before: string[]): Promise<Row[]> {
  const { rows } = await target.client.query<Row>(
    "SELECT * FROM notifications WHERE NOT (id = ANY($1::uuid[])) ORDER BY recipient_id", [before]);
  return rows;
}

/** 確定した操作で新しく記録された通知が、設計どおりの宛先・件数・種類・内容で、操作と同じ時刻に保存されたこと。 */
async function expectNotifications(kind: Kind, prepared: Prepared, response: Result, rows: Row[]) {
  const committedAt = response.body.data!.committedAt!;
  let triggerId = prepared.targetId;
  if (prepared.auditTrigger) {
    // 非表示の契機は、同じトランザクションで記録した監査ログ。
    ({ id: triggerId } = await one<{ id: string }>(
      "SELECT id FROM audit_logs WHERE target_id = $1 AND created_at = $2", [prepared.targetId, committedAt]));
  }
  expect(rows).toHaveLength(prepared.recipients.length);
  expect(rows).toEqual(prepared.recipients.map(id).sort().map((recipientId) => expect.objectContaining({
    recipient_id: recipientId,
    kind,
    ...Object.fromEntries(references.map((column) => [column, column === prepared.reference ? prepared.targetId : null])),
    event_key: `${kind}:${prepared.targetId}:${triggerId}`,
    public_message: prepared.message,
    read_at: null,
  })));
  for (const row of rows) {
    // 業務操作と同じトランザクションの時刻（操作記録の確定時刻）で保存されている。
    expect(row.created_at.toISOString()).toBe(committedAt);
    // AC-02：対象の題名・本文を保存しない。
    expect(JSON.stringify(row)).not.toContain(secret);
  }
}

describe("#17 ① 通知の生成（10種類）", () => {
  it("10種類の通知 kind をすべて確認対象にしている", () => {
    expect(new Set(scenarios.map(({ kind }) => kind))).toEqual(new Set<Kind>([
      "qa_answer_created", "qa_comment_created", "qa_reply_created", "qa_hidden",
      "notice_review_requested", "notice_review_decided", "event_review_requested", "event_review_decided",
      "profile_review_decided", "profile_hidden",
    ]));
  });

  it.each(scenarios.map((scenario) => [scenario.kind, scenario.name, scenario] as const))(
    "AC-01・AC-02 %s：%s。宛先・件数・保存内容が設計どおりで、再送で重複しない",
    async (kind, _name, scenario) => {
      const prepared = await scenario.prepare();
      const before = await notificationIds();
      const key = randomUUID();
      const response = await prepared.act(key);
      expect(response.status, `${scenario.name}: ${response.text}`).toBeLessThan(300);
      const created = await notificationsSince(before);
      await expectNotifications(kind, prepared, response, created);

      // AC-01：同じ再送キーの再送は最初の結果を返し、通知を重複して作らない。
      const replay = await prepared.act(key);
      expect(replay.status).toBe(response.status);
      expect(replay.body.meta.replayed).toBe(true);
      expect(replay.body.data).toEqual(response.body.data);
      expect(await notificationsSince(before)).toEqual(created);
    },
  );

  it.each(scenarios.map((scenario) => [scenario.kind, scenario.name, scenario] as const))(
    "AC-01 %s：%s。通知の保存に失敗すると業務操作も保存されず、同じ再送キーで再試行できる",
    async (kind, _name, scenario) => {
      const prepared = await scenario.prepare();
      const state = await prepared.observe();
      const before = await notificationIds();
      const key = randomUUID();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      await target.client.query(
        `ALTER TABLE notifications ADD CONSTRAINT reject_notification_for_test CHECK (kind <> '${kind}') NOT VALID`);
      try {
        const failed = await prepared.act(key);
        expect(failed.status, `${scenario.name}: ${failed.text}`).toBe(500);
        expect(failed.text).not.toContain(secret);
      } finally {
        await target.client.query("ALTER TABLE notifications DROP CONSTRAINT reject_notification_for_test");
        logged.mockRestore();
      }
      expect(await prepared.observe()).toEqual(state);
      expect(await notificationsSince(before)).toEqual([]);
      const { rows: receipts } = await target.client.query("SELECT 1 FROM operation_receipts WHERE request_key = $1", [key]);
      expect(receipts).toEqual([]);

      const retried = await prepared.act(key);
      expect(retried.status, `${scenario.name}: ${retried.text}`).toBeLessThan(300);
      expect(retried.body.meta.replayed).toBeUndefined();
      await expectNotifications(kind, prepared, retried, await notificationsSince(before));
    },
  );
});
