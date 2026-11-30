import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { seedDevelopmentData } from "../../scripts/development-seed";
import { migrateDatabase } from "../../scripts/lib/database-management";
import { endPool, isolatedDatabase } from "./isolated-database";

const origin = "https://school.example";
const day = 24 * 60 * 60 * 1_000;
const jstOffset = 9 * 60 * 60 * 1_000;
const secret = "OnlyInStoredContent";

let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;
let ids: Map<string, string>;
let eventsRoute: typeof import("../../src/app/api/v1/events/route");
let eventRoute: typeof import("../../src/app/api/v1/events/[eventId]/route");
let revisionsRoute: typeof import("../../src/app/api/v1/events/[eventId]/revisions/route");
let ipCounter = 0;
const cookies = new Map<string, string>();

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString(), max: 5 });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-event-mutations-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  credentials = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8")) as Record<string, string>;
  const { rows } = await target.client.query<{ id: string; username: string }>(
    'SELECT id, username FROM "user" WHERE username IS NOT NULL',
  );
  ids = new Map(rows.map(({ id, username }) => [username, id]));
  eventsRoute = await import("../../src/app/api/v1/events/route");
  eventRoute = await import("../../src/app/api/v1/events/[eventId]/route");
  revisionsRoute = await import("../../src/app/api/v1/events/[eventId]/revisions/route");
});

beforeEach(async () => {
  await target.client.query("TRUNCATE events, event_revisions, event_requests, notifications, operation_receipts");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await endPool(pool);
  if (credentialsDir) await rm(credentialsDir, { recursive: true, force: true });
  await target?.dispose();
});

function id(username: string) {
  const value = ids.get(username);
  if (!value) throw new Error(`Missing test account: ${username}`);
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

type Body = {
  data?: Record<string, unknown> & { resource?: { type: string; id: string }; state?: string; version?: number | null };
  error?: { code: string; fields?: { path: string; code: string }[] };
  meta: { replayed?: true };
};

async function parse(response: Response) {
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) as Body };
}

async function create(username: string, content: unknown, key: string = randomUUID()) {
  return parse(await eventsRoute.POST(new Request(origin + "/api/v1/events", {
    method: "POST",
    headers: { Cookie: await cookieFor(username), Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(content),
  }), {}));
}

async function revise(username: string, eventId: string, body: unknown, key: string = randomUUID()) {
  return parse(await revisionsRoute.POST(new Request(`${origin}/api/v1/events/${eventId}/revisions`, {
    method: "POST",
    headers: { Cookie: await cookieFor(username), Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ eventId }) }));
}

async function detail(username: string, eventId: string) {
  return parse(await eventRoute.GET(new Request(`${origin}/api/v1/events/${eventId}`, {
    headers: { Cookie: await cookieFor(username) },
  }), { params: Promise.resolve({ eventId }) }));
}

/** 今日（JST）の開始時刻から日数をずらした UTC の ISO 文字列。 */
function jstDayStart(offsetDays: number) {
  const jstDay = Math.floor((Date.now() + jstOffset) / day);
  return new Date((jstDay + offsetDays) * day - jstOffset).toISOString();
}

function content(overrides: Record<string, unknown> = {}) {
  return {
    title: "説明会",
    description: "概要",
    startsAt: new Date(Date.parse(jstDayStart(7)) + 10 * 60 * 60 * 1_000).toISOString().replace("Z", "+00:00"),
    endsAt: null,
    format: "in_person",
    venue: "体育館",
    participationInfo: null,
    externalUrl: "https://example.test/apply",
    ...overrides,
  };
}

type Fixture = {
  author?: string; origin?: "staff" | "student" | "alumni"; startsAt?: string; endsAt?: string | null;
  hidden?: boolean; cancelled?: boolean; unpublished?: boolean; pending?: boolean;
};

/** 公開版を持つイベントを直接作成する。 */
async function addEvent(fixture: Fixture = {}) {
  const { rows: [event] } = await target.client.query<{ id: string }>(`
    INSERT INTO events (author_id, origin_kind, forced_hidden_at, cancelled_at, cancellation_reason)
    VALUES ($1, $2, CASE WHEN $3 THEN now() END, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN '雨天' END)
    RETURNING id`, [id(fixture.author ?? "poc_s001"), fixture.origin ?? "student", fixture.hidden ?? false, fixture.cancelled ?? false]);
  const { rows: [revision] } = await target.client.query<{ id: string }>(`
    INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, ends_at, format, venue)
    VALUES ($1, 1, '公開題名', '公開本文', $2, $3, 'in_person', '旧会場') RETURNING id`,
  [event.id, fixture.startsAt ?? jstDayStart(3), fixture.endsAt ?? null]);
  if (!fixture.unpublished) {
    await target.client.query("UPDATE events SET public_revision_id = $2, first_published_at = now() WHERE id = $1", [event.id, revision.id]);
  }
  if (fixture.pending || fixture.unpublished) {
    await target.client.query(
      "INSERT INTO event_requests (event_id, revision_id, request_kind) VALUES ($1, $2, $3)",
      [event.id, revision.id, fixture.unpublished ? "new" : "edit"],
    );
  }
  return event.id;
}

async function rowCounts() {
  const { rows: [counts] } = await target.client.query<{ events: number; revisions: number; requests: number; notifications: number }>(`
    SELECT (SELECT count(*) FROM events)::int AS events, (SELECT count(*) FROM event_revisions)::int AS revisions,
      (SELECT count(*) FROM event_requests)::int AS requests, (SELECT count(*) FROM notifications)::int AS notifications`);
  return counts;
}

it("SEC-06 学校職員兼アプリ管理者の新規作成は審査なしで即時公開され、通知を作らない", async () => {
  const input = content({ title: "職員主催", endsAt: null, externalUrl: undefined });
  const { status, body } = await create("poc_staff_mgr", input);
  expect(status).toBe(201);
  expect(body.data).toMatchObject({ resource: { type: "event" }, version: 1, state: "public" });
  const eventId = body.data!.resource!.id;

  const { rows: [event] } = await target.client.query(
    "SELECT origin_kind, version, first_published_at IS NOT NULL AS published FROM events WHERE id = $1", [eventId]);
  expect(event).toEqual({ origin_kind: "staff", version: 1, published: true });
  expect(await rowCounts()).toMatchObject({ events: 1, revisions: 1, requests: 0, notifications: 0 });

  const shown = await detail("poc_s002", eventId);
  expect(shown.status).toBe(200);
  expect(shown.body.data).toMatchObject({
    originKind: "staff",
    holdingState: "scheduled",
    content: { title: "職員主催", endsAt: null, externalUrl: null, startsAt: new Date(input.startsAt).toISOString() },
  });
});

it("在校生・卒業生（アプリ管理者兼任を含む）の新規作成は審査に回り、本人以外の管理者へ審査依頼を通知する", async () => {
  for (const username of ["poc_s001", "poc_a001", "poc_s_mgr"]) {
    const { status, body } = await create(username, content({ title: secret }));
    expect(status).toBe(201);
    expect(body.data).toMatchObject({ resource: { type: "event_request" }, version: 1, state: "pending" });
    const requestId = body.data!.resource!.id;
    const { rows: [request] } = await target.client.query<{ event_id: string; request_kind: string; status: string; origin_kind: string; public_revision_id: string | null }>(`
      SELECT r.event_id, r.request_kind, r.status, e.origin_kind, e.public_revision_id
      FROM event_requests r JOIN events e ON e.id = r.event_id WHERE r.id = $1`, [requestId]);
    expect(request).toMatchObject({
      request_kind: "new", status: "pending", origin_kind: username.startsWith("poc_a") ? "alumni" : "student", public_revision_id: null,
    });
    const shown = await detail("poc_s002", request.event_id);
    expect(shown.status).toBe(404);
    expect(shown.text).not.toContain(secret);

    const { rows: recipients } = await target.client.query<{ recipient_id: string }>(
      "SELECT recipient_id FROM notifications WHERE event_request_id = $1 AND kind = 'event_review_requested' ORDER BY recipient_id",
      [requestId]);
    const expected = ["poc_school", "poc_s_mgr", "poc_a_mgr", "poc_staff_mgr"].filter((name) => name !== username).map(id).sort();
    expect(recipients.map(({ recipient_id }) => recipient_id)).toEqual(expected);
  }
  const list = await parse(await eventsRoute.GET(new Request(`${origin}/api/v1/events`, {
    headers: { Cookie: await cookieFor("poc_s002") },
  }), {}));
  expect(list.text).not.toContain(secret);
});

it("新規作成は開始日が今日（JST）なら開始時刻を過ぎていても受け付け、前日以前は422で何も保存しない", async () => {
  const today = await create("poc_staff", content({ startsAt: jstDayStart(0), endsAt: null }));
  expect(today.status).toBe(201);
  await target.client.query("TRUNCATE events, event_revisions, event_requests, notifications");

  const yesterday = await create("poc_s001", content({ startsAt: new Date(Date.parse(jstDayStart(0)) - 1).toISOString() }));
  expect(yesterday.status).toBe(422);
  expect(yesterday.body.error).toMatchObject({ code: "VALIDATION_FAILED", fields: [{ path: "startsAt", code: "starts_before_today" }] });
  expect(await rowCounts()).toEqual({ events: 0, revisions: 0, requests: 0, notifications: 0 });
});

it("形式別の必須項目・日時の整合・外部URL・未定義の項目を422で拒否する", async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ venue: null }, "venue"],
    [{ format: "online", venue: null }, "participationInfo"],
    [{ format: "hybrid", participationInfo: null }, "participationInfo"],
    [{ endsAt: content().startsAt }, "endsAt"],
    [{ startsAt: "2099-01-01T10:00:00" }, "startsAt"],
    [{ startsAt: "2099-01-01" }, "startsAt"],
    [{ externalUrl: "javascript:alert(1)" }, "externalUrl"],
    [{ externalUrl: "https://example.test/\0" }, "externalUrl"],
    [{ title: "あ".repeat(101) }, "title"],
    [{ description: "   " }, "description"],
    [{ authorId: id("poc_s002") }, ""],
  ];
  for (const [overrides, path] of cases) {
    const { status, body } = await create("poc_s001", content(overrides));
    expect(status, JSON.stringify(overrides)).toBe(422);
    expect(body.error?.fields?.map((field) => field.path)).toContain(path);
  }
  expect(await rowCounts()).toEqual({ events: 0, revisions: 0, requests: 0, notifications: 0 });
});

it("プロフィール非表示・停止中の利用者は作成できず、同じ再送キーの再送は結果を重複させない", async () => {
  expect((await create("poc_hidden", content())).body.error?.code).toBe("PROFILE_WRITE_RESTRICTED");
  const suspended = await create("poc_suspended", content());
  expect([suspended.status, suspended.body.error?.code]).toEqual([403, "ACCOUNT_SUSPENDED"]);
  expect(await rowCounts()).toMatchObject({ events: 0 });

  const key = randomUUID();
  const first = await create("poc_s001", content(), key);
  const again = await create("poc_s001", content(), key);
  expect(again.status).toBe(201);
  expect(again.body.data).toEqual(first.body.data);
  expect(again.body.meta.replayed).toBe(true);
  expect((await create("poc_s001", content({ title: "別内容" }), key)).body.error?.code).toBe("IDEMPOTENCY_KEY_REUSED");
  expect(await rowCounts()).toMatchObject({ events: 1, revisions: 1, requests: 1 });
});

it("AC-02 在校生の公開後編集は審査に回り、審査中は旧公開版を維持して別の編集を拒否する", async () => {
  const eventId = await addEvent();
  const edited = await revise("poc_s001", eventId, { expectedVersion: 1, content: content({ title: secret }) });
  expect(edited.status).toBe(200);
  expect(edited.body.data).toMatchObject({ resource: { type: "event_request" }, version: 1, state: "pending" });
  const { rows: [request] } = await target.client.query(
    "SELECT request_kind, status FROM event_requests WHERE id = $1", [edited.body.data!.resource!.id]);
  expect(request).toEqual({ request_kind: "edit", status: "pending" });
  const { rows: [event] } = await target.client.query("SELECT version FROM events WHERE id = $1", [eventId]);
  expect(event.version).toBe(2);

  const shown = await detail("poc_s002", eventId);
  expect(shown.body.data).toMatchObject({ content: { title: "公開題名", venue: "旧会場" } });
  expect(shown.text).not.toContain(secret);

  expect((await revise("poc_s001", eventId, { expectedVersion: 2, content: content() })).body.error?.code).toBe("STATE_CONFLICT");
  expect((await revise("poc_s001", eventId, { expectedVersion: 1, content: content() })).body.error?.code).toBe("VERSION_CONFLICT");
});

it("AC-02 他人・未公開・存在しないイベントの編集は404で、内容を返さない", async () => {
  const eventId = await addEvent();
  const unpublished = await addEvent({ unpublished: true });
  for (const [username, target] of [["poc_s002", eventId], ["poc_school", eventId], ["poc_s001", unpublished], ["poc_s001", randomUUID()]]) {
    const { status, body, text } = await revise(username, target, { expectedVersion: 1, content: content() });
    expect(status).toBe(404);
    expect(body.error?.code).toBe("NOT_FOUND");
    expect(text).not.toContain("公開題名");
  }
});

it("学校職員の公開後編集は即時に公開版を切り替え、開始日が過去でも終了前なら受け付ける", async () => {
  const eventId = await addEvent({
    author: "poc_staff", origin: "staff", startsAt: jstDayStart(-1), endsAt: jstDayStart(2),
  });
  // 保存できない文字を含む外部URLは、書き込みの失敗（500）ではなく項目別の422にする。
  const invalidUrl = await revise("poc_staff", eventId, { expectedVersion: 1, content: content({ externalUrl: "https://example.test/\0" }) });
  expect([invalidUrl.status, invalidUrl.body.error?.fields?.map((field) => field.path)]).toEqual([422, ["content.externalUrl"]]);

  const input = content({ title: "更新後", startsAt: jstDayStart(-1), endsAt: jstDayStart(3), format: "online", venue: null, participationInfo: "URLは前日に案内" });
  const { status, body } = await revise("poc_staff", eventId, { expectedVersion: 1, content: input });
  expect(status).toBe(200);
  expect(body.data).toMatchObject({ resource: { type: "event", id: eventId }, version: 2, state: "public" });
  expect(await rowCounts()).toMatchObject({ revisions: 2, requests: 0, notifications: 0 });
  const shown = await detail("poc_s002", eventId);
  expect(shown.body.data).toMatchObject({
    content: { title: "更新後", format: "online", venue: null, participationInfo: "URLは前日に案内", externalUrl: "https://example.test/apply" },
    holdingState: "scheduled",
  });
});

it("SEC-11 強制非表示中のイベントも主催者は終了前に編集でき、非表示と再承認の条件を維持する", async () => {
  const staffEvent = await addEvent({ author: "poc_staff", origin: "staff", hidden: true });
  const staffEdit = await revise("poc_staff", staffEvent, { expectedVersion: 1, content: content({ title: "職員の更新" }) });
  expect(staffEdit.body.data).toMatchObject({ resource: { type: "event", id: staffEvent }, state: "hidden" });

  const studentEvent = await addEvent({ hidden: true });
  const studentEdit = await revise("poc_s001", studentEvent, { expectedVersion: 1, content: content({ title: "在校生の更新" }) });
  expect(studentEdit.body.data).toMatchObject({ resource: { type: "event_request" }, state: "pending" });

  const { rows } = await target.client.query<{ id: string; hidden: boolean; title: string }>(`
    SELECT e.id, e.forced_hidden_at IS NOT NULL AS hidden, r.title
    FROM events e JOIN event_revisions r ON r.id = e.public_revision_id ORDER BY e.id`);
  expect(rows).toEqual(expect.arrayContaining([
    { id: staffEvent, hidden: true, title: "職員の更新" },
    { id: studentEvent, hidden: true, title: "公開題名" },
  ]));
  expect((await detail("poc_s002", staffEvent)).status).toBe(404);
});

it("SEC-12 開催終了・中止したイベントは主催者も編集できず、申請や版を作らない", async () => {
  const ended = await addEvent({ startsAt: jstDayStart(-1), endsAt: null });
  const endedAtNow = await addEvent({ startsAt: jstDayStart(-1), endsAt: new Date(Date.now() - 1_000).toISOString() });
  const cancelled = await addEvent({ cancelled: true });
  const staffEnded = await addEvent({ author: "poc_staff", origin: "staff", startsAt: jstDayStart(-2), endsAt: jstDayStart(-1) });
  for (const [username, eventId] of [["poc_s001", ended], ["poc_s001", endedAtNow], ["poc_s001", cancelled], ["poc_staff", staffEnded]]) {
    const { status, body } = await revise(username, eventId, { expectedVersion: 1, content: content() });
    expect(status).toBe(409);
    expect(body.error?.code).toBe("STATE_CONFLICT");
  }
  expect(await rowCounts()).toMatchObject({ events: 4, revisions: 4, requests: 0, notifications: 0 });
  const { rows: [state] } = await target.client.query(
    "SELECT cancellation_reason, version FROM events WHERE id = $1", [cancelled]);
  expect(state).toEqual({ cancellation_reason: "雨天", version: 1 });
});

it("プロフィール非表示中は自分の公開済みイベントも編集できない", async () => {
  const eventId = await addEvent({ author: "poc_hidden", origin: "alumni" });
  const { status, body } = await revise("poc_hidden", eventId, { expectedVersion: 1, content: content() });
  expect(status).toBe(403);
  expect(body.error?.code).toBe("PROFILE_WRITE_RESTRICTED");
  expect(await rowCounts()).toMatchObject({ revisions: 1, requests: 0 });
});
