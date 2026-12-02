import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedDevelopmentData } from "../../scripts/development-seed";
import { migrateDatabase } from "../../scripts/lib/database-management";
import { endPool, isolatedDatabase } from "./isolated-database";

/**
 * ホーム（#18、GE-01、API-COM-02）。実際の Route Handler を実セッションで呼ぶ。
 * AC-01：各領域の公開・認可条件と設計上の並び順を守る（各5件）。
 * AC-02：管理導線は有効な管理者だけに表示する。
 * AC-03：停止中は本文も件数も返さない。
 */

const origin = "https://school.example";
/** 権限外のデータに付ける目印。応答の本文に含まれないことを確認する。 */
const secret = "HOME_SECRET";

let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;
let homeRoute: typeof import("../../src/app/api/v1/home/route");
let ipCounter = 0;
const ids = new Map<string, string>();
const cookies = new Map<string, string>();

/** 各領域で表示される見込みのID（並び順どおり）。 */
const expected = { questions: [] as string[], notices: [] as string[], events: [] as string[], notifications: [] as string[] };

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString(), max: 5 });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-home-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  credentials = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8"));
  const { rows } = await target.client.query<{ id: string; username: string }>('SELECT id, username FROM "user" WHERE username IS NOT NULL');
  for (const { id, username } of rows) ids.set(username, id);
  // seed のコンテンツは件数・並び順の確認に影響しないよう消し、このテストのデータだけにする。
  await target.client.query(`TRUNCATE qa_questions, qa_responses, notices, notice_revisions, notice_requests,
    events, event_revisions, event_requests, notifications CASCADE`);
  await addFixtures();
  homeRoute = await import("../../src/app/api/v1/home/route");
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

type Item = { id: string; title?: string; message?: string };
type Body = {
  data?: {
    questions: Item[]; notices: Item[]; events: (Item & { startsAt: string; holdingState: string })[];
    notifications: (Item & Record<string, unknown>)[]; unreadNotificationCount: number; navigation: { canEnterAdmin: boolean };
  };
  error?: { code: string };
  meta: Record<string, unknown>;
};

async function home(viewer: string | null, search = "") {
  const headers: Record<string, string> = viewer ? { Cookie: await cookieFor(viewer) } : {};
  const response = await homeRoute.GET(new Request(`${origin}/api/v1/home${search}`, { headers }), {});
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text) as Body, text };
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

async function addQuestion(title: string, createdAt: string, state: { hidden?: boolean; deleted?: boolean } = {}) {
  const { rows } = await target.client.query<{ id: string }>(`
    INSERT INTO qa_questions (author_id, category_id, title, body_markdown, author_label, resolution, created_at, forced_hidden_at, deleted_at)
    VALUES ($1, (SELECT id FROM qa_categories WHERE code = 'learning'), $2, '本文', '投稿時の表示名', 'open', $3,
      CASE WHEN $4 THEN now() END, CASE WHEN $5 THEN now() END)
    RETURNING id
  `, [id("poc_s001"), title, createdAt, state.hidden ?? false, state.deleted ?? false]);
  return rows[0].id;
}

async function addNotice(title: string, firstPublishedAt: string | null, state: { hidden?: boolean; deleted?: boolean } = {}) {
  const { rows: [{ id: noticeId }] } = await target.client.query<{ id: string }>(`
    INSERT INTO notices (author_id, origin_kind, version, first_published_at, forced_hidden_at, deleted_at)
    VALUES ($1, 'school', 1, $2, CASE WHEN $3 THEN now() END, CASE WHEN $4 THEN now() END) RETURNING id
  `, [id("poc_school"), firstPublishedAt, state.hidden ?? false, state.deleted ?? false]);
  const { rows: [{ id: revisionId }] } = await target.client.query<{ id: string }>(`
    INSERT INTO notice_revisions (notice_id, revision_no, title, body, category_code)
    VALUES ($1, 1, $2, '本文', 'general') RETURNING id
  `, [noticeId, title]);
  if (firstPublishedAt) await target.client.query("UPDATE notices SET public_revision_id = $1 WHERE id = $2", [revisionId, noticeId]);
  return noticeId;
}

async function addEvent(title: string, startsAt: string, state: {
  endsAt?: string; hidden?: boolean; cancelled?: boolean; unpublished?: boolean; createdAt?: string;
} = {}) {
  const { rows: [event] } = await target.client.query<{ id: string }>(`
    INSERT INTO events (author_id, origin_kind, created_at, forced_hidden_at, cancelled_at, cancellation_reason)
    VALUES ($1, 'student', coalesce($2::timestamptz, now()), CASE WHEN $3 THEN now() END, CASE WHEN $4 THEN now() END,
      CASE WHEN $4 THEN '都合により中止' END)
    RETURNING id`, [id("poc_s001"), state.createdAt ?? null, state.hidden ?? false, state.cancelled ?? false]);
  const { rows: [revision] } = await target.client.query<{ id: string }>(`
    INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, ends_at, format)
    VALUES ($1, 1, $2, '説明', $3, $4, 'online') RETURNING id`, [event.id, title, startsAt, state.endsAt ?? null]);
  if (!state.unpublished) {
    await target.client.query("UPDATE events SET public_revision_id = $2, first_published_at = now() WHERE id = $1", [event.id, revision.id]);
  }
  return event.id;
}

async function addNotification(recipient: string, createdAt: string, message: string, read = false) {
  const { rows } = await target.client.query<{ id: string }>(`
    INSERT INTO notifications (recipient_id, kind, profile_user_id, event_key, public_message, read_at, created_at)
    VALUES ($1, 'profile_hidden', $1, $2, $3, CASE WHEN $5 THEN $4::timestamptz END, $4) RETURNING id
  `, [id(recipient), `test-home:${randomUUID()}`, message, createdAt, read]);
  return rows[0].id;
}

/** 各領域に、表示対象を6件以上と権限外のデータを用意する。表示対象の作成順は並び順と一致させない。 */
async function addFixtures() {
  // Q&A：作成日時の新しい順。最新の質問は非表示・削除済みにして、表示に含まれないことを確認する。
  const questions = [];
  for (const minutes of [30, 10, 50, 20, 60, 40]) questions.push({ minutes, id: await addQuestion(`質問${minutes}`, minutesAgo(minutes)) });
  await addQuestion(`${secret} 非表示の質問`, minutesAgo(1), { hidden: true });
  await addQuestion(`${secret} 削除済みの質問`, minutesAgo(2), { deleted: true });
  expected.questions = questions.sort((a, b) => a.minutes - b.minutes).slice(0, 5).map((question) => question.id);

  // お知らせ：初回公開日時の新しい順。未公開・非表示・削除済みは含めない。
  const notices = [];
  for (const minutes of [15, 5, 35, 25, 55, 45]) notices.push({ minutes, id: await addNotice(`お知らせ${minutes}`, minutesAgo(minutes)) });
  await addNotice(`${secret} 未公開のお知らせ`, null);
  await addNotice(`${secret} 非表示のお知らせ`, minutesAgo(1), { hidden: true });
  await addNotice(`${secret} 削除済みのお知らせ`, minutesAgo(2), { deleted: true });
  expected.notices = notices.sort((a, b) => a.minutes - b.minutes).slice(0, 5).map((notice) => notice.id);

  // イベント：開催予定（開催中を含む）を開始日時の早い順。終了・中止・非表示・未公開は含めない。
  const ongoing = await addEvent("開催中のイベント", minutesAgo(60), { endsAt: daysFromNow(1), createdAt: minutesAgo(1) });
  const upcoming = [];
  for (const days of [3, 1, 6, 2, 5, 4]) upcoming.push({ days, id: await addEvent(`イベント${days}`, daysFromNow(days)) });
  await addEvent(`${secret} 終了したイベント`, "2020-01-01T00:00:00Z", { endsAt: "2020-01-01T01:00:00Z" });
  await addEvent(`${secret} 中止したイベント`, daysFromNow(0.5), { cancelled: true });
  await addEvent(`${secret} 非表示のイベント`, daysFromNow(0.5), { hidden: true });
  await addEvent(`${secret} 未公開のイベント`, daysFromNow(0.5), { unpublished: true });
  expected.events = [ongoing, ...upcoming.sort((a, b) => a.days - b.days).slice(0, 4).map((event) => event.id)];

  // 通知：受信者本人の通知を受信日時の新しい順。他人宛ての通知は含めない。未読は7件のうち6件。
  const own = [];
  for (const minutes of [12, 2, 32, 22, 52, 42]) own.push({ minutes, id: await addNotification("poc_s002", minutesAgo(minutes), `通知${minutes}`) });
  own.push({ minutes: 62, id: await addNotification("poc_s002", minutesAgo(62), "既読の通知", true) });
  await addNotification("poc_s001", minutesAgo(1), `${secret} 他人宛ての通知`);
  expected.notifications = own.sort((a, b) => a.minutes - b.minutes).slice(0, 5).map((notification) => notification.id);
}

describe("AC-01：各領域の公開・認可条件と設計上の並び順を守る", () => {
  it("AC-01 4領域を各5件まで、設計どおりの順に返し、権限外のデータを本文・件数に含めない", async () => {
    const { status, body, text } = await home("poc_s002");
    expect(status).toBe(200);
    expect(body.data!.questions.map((item) => item.id)).toEqual(expected.questions);
    expect(body.data!.notices.map((item) => item.id)).toEqual(expected.notices);
    expect(body.data!.events.map((item) => item.id)).toEqual(expected.events);
    expect(body.data!.events.every((event) => event.holdingState === "scheduled")).toBe(true);
    expect(body.data!.notifications.map((item) => item.id)).toEqual(expected.notifications);
    expect(body.data!.unreadNotificationCount).toBe(6);
    expect(text).not.toContain(secret);
  });

  it("AC-01 通知は API設計書の NotificationView の項目だけを返し、画面向けの情報を含めない", async () => {
    const { body } = await home("poc_s002");
    for (const notification of body.data!.notifications) {
      expect(Object.keys(notification).sort()).toEqual(["createdAt", "id", "kind", "message", "readAt", "targetState"]);
    }
    expect(Object.keys(body.data!).sort()).toEqual(
      ["events", "navigation", "notices", "notifications", "questions", "unreadNotificationCount"]);
  });

  it("AC-01 通知と未読件数は受信者本人のものだけにする", async () => {
    const { body } = await home("poc_s001");
    expect(body.data!.notifications.map((item) => item.message)).toEqual([`${secret} 他人宛ての通知`]);
    expect(body.data!.unreadNotificationCount).toBe(1);
    // 他の領域は閲覧者によらず同じ内容。
    expect(body.data!.questions.map((item) => item.id)).toEqual(expected.questions);
  });

  it("AC-01 未定義のクエリーは 400 にする", async () => {
    const { status, body } = await home("poc_s002", "?limit=10");
    expect({ status, code: body.error?.code }).toEqual({ status: 400, code: "BAD_REQUEST" });
  });
});

describe("AC-02：管理導線は有効な管理者だけに表示する", () => {
  it.each([
    ["poc_s002", false], ["poc_a001", false], ["poc_school", true], ["poc_s_mgr", true],
  ] as const)("AC-02 %s の管理導線は %s", async (username, canEnterAdmin) => {
    const { status, body } = await home(username);
    expect(status).toBe(200);
    expect(body.data!.navigation).toEqual({ canEnterAdmin });
  });

  it.each([
    ["アプリ管理権限を解除された", "app_manager = false", "app_manager = true"],
    ["プロフィールが非表示の", "profile_state = 'hidden'", "profile_state = 'public'"],
  ])("AC-02 %sアプリ管理者には、次の取得から管理導線を出さない", async (_label, change, restore) => {
    try {
      await target.client.query(`UPDATE community_users SET ${change} WHERE user_id = $1`, [id("poc_s_mgr")]);
      const { status, body } = await home("poc_s_mgr");
      expect(status).toBe(200);
      expect(body.data!.navigation).toEqual({ canEnterAdmin: false });
    } finally {
      await target.client.query(`UPDATE community_users SET ${restore} WHERE user_id = $1`, [id("poc_s_mgr")]);
    }
  });
});

describe("AC-03：停止中は本文も件数も返さない", () => {
  it.each([
    [null, 401, "AUTH_REQUIRED"], ["poc_suspended", 403, "ACCOUNT_SUSPENDED"],
  ] as const)("AC-03 %s は %i とし、ホームの内容・件数を返さない", async (viewer, status, code) => {
    await addNotification("poc_suspended", minutesAgo(1), `${secret} 停止中の利用者宛ての通知`);
    const response = await home(viewer);
    expect({ status: response.status, code: response.body.error?.code }).toEqual({ status, code });
    expect(Object.keys(response.body).sort()).toEqual(["error", "meta"]);
    expect(response.text).not.toContain(secret);
    expect(response.text).not.toContain("質問");
    expect(response.text).not.toContain("unreadNotificationCount");
  });
});
