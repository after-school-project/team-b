import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedDevelopmentData } from "../../scripts/development-seed";
import { migrateDatabase } from "../../scripts/lib/database-management";
import { endPool, isolatedDatabase } from "./isolated-database";

const origin = "https://school.example";
const day = 24 * 60 * 60 * 1_000;
const jstOffset = 9 * 60 * 60 * 1_000;
/** 申請の本文にだけ入れる文字列。拒否時の応答に含まれないことを確認する。 */
const secret = "OnlyInRequestContent";
const endedReason = "開催終了に伴い、自動で取り下げました。";

let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;
let ids: Map<string, string>;
let requestsRoute: typeof import("../../src/app/api/v1/admin/event-requests/route");
let requestRoute: typeof import("../../src/app/api/v1/admin/event-requests/[requestId]/route");
let decisionRoute: typeof import("../../src/app/api/v1/admin/event-requests/[requestId]/decision/route");
let eventsRoute: typeof import("../../src/app/api/v1/admin/events/route");
let eventRoute: typeof import("../../src/app/api/v1/admin/events/[eventId]/route");
let visibilityRoute: typeof import("../../src/app/api/v1/admin/events/[eventId]/visibility/route");
let publicEventRoute: typeof import("../../src/app/api/v1/events/[eventId]/route");
let myRequestRoute: typeof import("../../src/app/api/v1/me/event-requests/[requestId]/route");
let ipCounter = 0;
const cookies = new Map<string, string>();

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString(), max: 6 });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-event-moderation-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  credentials = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8")) as Record<string, string>;
  const { rows } = await target.client.query<{ id: string; username: string }>(
    'SELECT id, username FROM "user" WHERE username IS NOT NULL',
  );
  ids = new Map(rows.map(({ id, username }) => [username, id]));
  requestsRoute = await import("../../src/app/api/v1/admin/event-requests/route");
  requestRoute = await import("../../src/app/api/v1/admin/event-requests/[requestId]/route");
  decisionRoute = await import("../../src/app/api/v1/admin/event-requests/[requestId]/decision/route");
  eventsRoute = await import("../../src/app/api/v1/admin/events/route");
  eventRoute = await import("../../src/app/api/v1/admin/events/[eventId]/route");
  visibilityRoute = await import("../../src/app/api/v1/admin/events/[eventId]/visibility/route");
  publicEventRoute = await import("../../src/app/api/v1/events/[eventId]/route");
  myRequestRoute = await import("../../src/app/api/v1/me/event-requests/[requestId]/route");
});

beforeEach(async () => {
  await target.client.query("TRUNCATE events, event_revisions, event_requests, notifications, operation_receipts, audit_logs");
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

type Item = Record<string, unknown> & { id: string; capabilities?: Record<string, boolean> };
type Body = {
  data?: Record<string, unknown> & {
    resource?: { type: string; id: string }; state?: string; version?: number | null;
    capabilities?: Record<string, boolean>; items?: Item[];
  };
  error?: { code: string; fields?: { path: string; code: string }[] };
  meta: { replayed?: true; page?: { totalCount: number } };
};

async function parse(response: Response) {
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) as Body };
}

async function mutationHeaders(username: string, key: string) {
  return { Cookie: await cookieFor(username), Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key };
}

const eventParams = (eventId: string) => ({ params: Promise.resolve({ eventId }) });
const requestParams = (requestId: string) => ({ params: Promise.resolve({ requestId }) });

async function get<T extends { GET: (request: Request, context: never) => Promise<Response> }>(
  route: T, username: string, path: string, context: unknown,
) {
  return parse(await route.GET(new Request(`${origin}/api/v1${path}`, {
    headers: { Cookie: await cookieFor(username) },
  }), context as never));
}

async function decide(username: string, requestId: string, body: unknown, key: string = randomUUID()) {
  return parse(await decisionRoute.POST(new Request(`${origin}/api/v1/admin/event-requests/${requestId}/decision`, {
    method: "POST", headers: await mutationHeaders(username, key), body: JSON.stringify(body),
  }), requestParams(requestId)));
}

async function changeVisibility(username: string, eventId: string, body: unknown, key: string = randomUUID()) {
  return parse(await visibilityRoute.POST(new Request(`${origin}/api/v1/admin/events/${eventId}/visibility`, {
    method: "POST", headers: await mutationHeaders(username, key), body: JSON.stringify(body),
  }), eventParams(eventId)));
}

const requestDetail = (username: string, requestId: string) =>
  get(requestRoute, username, `/admin/event-requests/${requestId}`, requestParams(requestId));
const requestList = (username: string, query = "") =>
  get(requestsRoute, username, `/admin/event-requests${query}`, { params: Promise.resolve({}) });
const eventDetail = (username: string, eventId: string) =>
  get(eventRoute, username, `/admin/events/${eventId}`, eventParams(eventId));
const eventList = (username: string, query = "") =>
  get(eventsRoute, username, `/admin/events${query}`, { params: Promise.resolve({}) });
const publicDetail = (username: string, eventId: string) =>
  get(publicEventRoute, username, `/events/${eventId}`, eventParams(eventId));

/** 今日（JST）の開始時刻から日数をずらした UTC の ISO 文字列。 */
function jstDayStart(offsetDays: number) {
  const jstDay = Math.floor((Date.now() + jstOffset) / day);
  return new Date((jstDay + offsetDays) * day - jstOffset).toISOString();
}

type RequestFixture = { status: "pending" | "rejected" | "withdrawn" | "approved"; startsAt?: string };
type Fixture = {
  author?: string;
  originKind?: "staff" | "student" | "alumni";
  /** 公開版の開始日時。省略すると未公開の本体にする。 */
  publishedStartsAt?: string;
  hidden?: boolean;
  cancelled?: boolean;
  /** 申請。公開済みなら edit、未公開なら new。配列の順に受付日時が新しくなる。 */
  requests?: RequestFixture[];
};

/** イベント・版・申請を直接作成する。 */
async function addEvent(fixture: Fixture) {
  const { rows: [event] } = await target.client.query<{ id: string }>(`
    INSERT INTO events (author_id, origin_kind, forced_hidden_at, cancelled_at, cancellation_reason)
    VALUES ($1, $2, CASE WHEN $3 THEN now() END, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN '雨天のため' END)
    RETURNING id`,
  [id(fixture.author ?? "poc_s001"), fixture.originKind ?? "student", fixture.hidden ?? false, fixture.cancelled ?? false]);
  let revisionNo = 0;
  async function addRevision(title: string, startsAt: string) {
    const { rows: [row] } = await target.client.query<{ id: string }>(`
      INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, format, venue)
      VALUES ($1, $2, $3, '本文', $4, 'in_person', '会場') RETURNING id`,
    [event.id, ++revisionNo, title, startsAt]);
    return row.id;
  }
  const published = fixture.publishedStartsAt !== undefined;
  if (published) {
    const revisionId = await addRevision("公開題名", fixture.publishedStartsAt!);
    await target.client.query("UPDATE events SET public_revision_id = $2, first_published_at = now() WHERE id = $1", [event.id, revisionId]);
  }
  const requestIds: string[] = [];
  for (const [index, request] of (fixture.requests ?? []).entries()) {
    const revisionId = await addRevision(`申請題名${index + 1} ${secret}`, request.startsAt ?? jstDayStart(5));
    const decided = request.status === "approved" || request.status === "rejected";
    const { rows: [row] } = await target.client.query<{ id: string }>(`
      INSERT INTO event_requests (event_id, revision_id, request_kind, status, submitted_at, decided_at, reviewer_id, decision_reason)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN $5::timestamptz + interval '1 minute' END, CASE WHEN $6 THEN $7 END,
        CASE WHEN $4 = 'rejected' THEN '日程を見直してください' END)
      RETURNING id`,
    [event.id, revisionId, published ? "edit" : "new", request.status,
      new Date(Date.now() - day + index * 60_000).toISOString(), decided, id("poc_school")]);
    requestIds.push(row.id);
  }
  return { eventId: event.id, requestIds };
}

async function eventRow(eventId: string) {
  const { rows: [row] } = await target.client.query<{
    version: number; public_revision_id: string | null; forced_hidden_at: Date | null; cancelled_at: Date | null;
    cancellation_reason: string | null; first_published_at: Date | null;
  }>(`SELECT version, public_revision_id, forced_hidden_at, cancelled_at, cancellation_reason, first_published_at
    FROM events WHERE id = $1`, [eventId]);
  return row;
}

async function requestRow(requestId: string) {
  const { rows: [row] } = await target.client.query<{
    status: string; version: number; revision_id: string; reviewer_id: string | null; decision_reason: string | null;
    withdrawal_reason: string | null;
  }>("SELECT status, version, revision_id, reviewer_id, decision_reason, withdrawal_reason FROM event_requests WHERE id = $1",
  [requestId]);
  return row;
}

async function notificationRows() {
  const { rows } = await target.client.query<{ recipient_id: string; kind: string; public_message: string }>(
    "SELECT recipient_id, kind, public_message FROM notifications ORDER BY created_at, id");
  return rows;
}

async function auditRows() {
  const { rows } = await target.client.query<{
    actor_id: string | null; action_type: string; target_type: string; target_id: string;
    before_state: unknown; after_state: unknown; public_reason: string | null;
  }>("SELECT actor_id, action_type, target_type, target_id, before_state, after_state, public_reason FROM audit_logs ORDER BY created_at, id");
  return rows;
}

function expectRejected(result: Awaited<ReturnType<typeof parse>>, status: number, code: string) {
  expect([result.status, result.body.error?.code]).toEqual([status, code]);
  expect(result.text).not.toContain(secret);
}

function eventContent(overrides: Record<string, unknown> = {}) {
  return {
    title: "修正後の説明会",
    description: "修正後の概要",
    startsAt: new Date(Date.parse(jstDayStart(7)) + 10 * 60 * 60 * 1_000).toISOString(),
    endsAt: null,
    format: "in_person",
    venue: "体育館",
    participationInfo: null,
    externalUrl: null,
    ...overrides,
  };
}

describe("申請の承認・却下（API-AE-01〜03）", () => {
  it("新規申請を承認すると公開し、申請者へ結果を通知する。再送は同じ結果で通知を重ねない", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending" }] });
    const detail = await requestDetail("poc_a_mgr", requestId);
    expect(detail.body.data).toMatchObject({
      id: requestId, resourceId: eventId, kind: "new", status: "pending", version: 1, needsDateCorrection: false,
      applicant: { userId: id("poc_s001") }, capabilities: { canReview: true },
    });
    const key = randomUUID();
    const approved = await decide("poc_a_mgr", requestId, { expectedVersion: 1, decision: "approve" }, key);
    expect([approved.status, approved.body.data]).toEqual([200, expect.objectContaining({
      resource: { type: "event_request", id: requestId }, version: 2, state: "approved",
    })]);
    const request = await requestRow(requestId);
    expect(request).toMatchObject({ status: "approved", version: 2, reviewer_id: id("poc_a_mgr"), decision_reason: null });
    expect(await eventRow(eventId)).toMatchObject({ version: 2, public_revision_id: request.revision_id, forced_hidden_at: null });
    expect((await eventRow(eventId)).first_published_at).not.toBeNull();
    expect((await publicDetail("poc_s002", eventId)).status).toBe(200);
    expect(await notificationRows()).toEqual([
      { recipient_id: id("poc_s001"), kind: "event_review_decided", public_message: "イベントの申請が承認されました。" },
    ]);

    const replay = await decide("poc_a_mgr", requestId, { expectedVersion: 1, decision: "approve" }, key);
    expect([replay.status, replay.body.meta.replayed, replay.body.data?.version]).toEqual([200, true, 2]);
    expectRejected(await decide("poc_school", requestId, { expectedVersion: 2, decision: "approve" }), 409, "STATE_CONFLICT");
    expect(await notificationRows()).toHaveLength(1);
  });

  it("AC-01 却下理由は必須で、空白だけの理由も拒否する。却下理由は申請者へ通知する", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending" }] });
    for (const body of [
      { expectedVersion: 1, decision: "reject" },
      { expectedVersion: 1, decision: "reject", reason: null },
      { expectedVersion: 1, decision: "reject", reason: " \n " },
    ]) {
      const result = await decide("poc_school", requestId, body);
      expectRejected(result, 422, "VALIDATION_FAILED");
      expect(result.body.error?.fields).toEqual([expect.objectContaining({ path: "reason" })]);
    }
    expect(await requestRow(requestId)).toMatchObject({ status: "pending", version: 1 });

    const rejected = await decide("poc_school", requestId, { expectedVersion: 1, decision: "reject", reason: "会場を明記してください" });
    expect(rejected.body.data).toMatchObject({ state: "rejected", version: 2 });
    expect(await requestRow(requestId)).toMatchObject({ status: "rejected", decision_reason: "会場を明記してください" });
    expect(await eventRow(eventId)).toMatchObject({ version: 2, public_revision_id: null });
    expect(await notificationRows()).toEqual([
      expect.objectContaining({ recipient_id: id("poc_s001"), kind: "event_review_decided" }),
    ]);
    expect((await requestDetail("poc_school", requestId)).body.data).toMatchObject({
      status: "rejected", decisionReason: "会場を明記してください", capabilities: { canReview: false },
    });
  });

  it("SEC-05 在校生・卒業生兼アプリ管理者は自分のイベント申請を承認・却下できない。一覧には審査不可として残る", async () => {
    for (const manager of ["poc_s_mgr", "poc_a_mgr"]) {
      const { requestIds: [requestId] } = await addEvent({
        author: manager, originKind: manager === "poc_s_mgr" ? "student" : "alumni", requests: [{ status: "pending" }],
      });
      expect((await requestDetail(manager, requestId)).body.data?.capabilities).toMatchObject({ canReview: false });
      expectRejected(await decide(manager, requestId, { expectedVersion: 1, decision: "approve" }), 403, "FORBIDDEN");
      expectRejected(await decide(manager, requestId, { expectedVersion: 1, decision: "reject", reason: "理由" }), 403, "FORBIDDEN");
      // 版番号が違っても、自己審査の拒否を先に返して対象の状態を明かさない。
      expectRejected(await decide(manager, requestId, { expectedVersion: 9, decision: "approve" }), 403, "FORBIDDEN");
      expect(await requestRow(requestId)).toMatchObject({ status: "pending", version: 1 });
      const list = await requestList(manager);
      expect(list.body.data?.items?.map((item) => item.id)).toContain(requestId);
    }
    expect(await notificationRows()).toEqual([]);
  });

  it("AC-02 過去日付の新規申請は日付修正まで承認・却下できず、修正後は修正後の版でだけ確定する", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending", startsAt: jstDayStart(-1) }] });
    expect((await requestDetail("poc_school", requestId)).body.data).toMatchObject({
      needsDateCorrection: true, capabilities: { canReview: false },
    });
    expect((await requestList("poc_school")).body.data?.items).toEqual([
      expect.objectContaining({ id: requestId, needsDateCorrection: true }),
    ]);
    expectRejected(await decide("poc_school", requestId, { expectedVersion: 1, decision: "approve" }), 409, "STATE_CONFLICT");
    expectRejected(await decide("poc_school", requestId, { expectedVersion: 1, decision: "reject", reason: "理由" }), 409, "STATE_CONFLICT");
    expect(await requestRow(requestId)).toMatchObject({ status: "pending", version: 1 });

    const modified = await parse(await myRequestRoute.PATCH(new Request(`${origin}/api/v1/me/event-requests/${requestId}`, {
      method: "PATCH", headers: await mutationHeaders("poc_s001", randomUUID()),
      body: JSON.stringify({ expectedVersion: 1, content: eventContent() }),
    }), requestParams(requestId)));
    expect(modified.body.data).toMatchObject({ state: "pending", version: 2 });
    expect((await requestDetail("poc_school", requestId)).body.data).toMatchObject({
      needsDateCorrection: false, version: 2, capabilities: { canReview: true },
    });
    // 修正前の版での審査は競合になり、修正後の版でだけ確定する。
    expectRejected(await decide("poc_school", requestId, { expectedVersion: 1, decision: "approve" }), 409, "VERSION_CONFLICT");
    expect((await decide("poc_school", requestId, { expectedVersion: 2, decision: "approve" })).body.data)
      .toMatchObject({ state: "approved", version: 3 });
    expect((await publicDetail("poc_s002", eventId)).body.data).toMatchObject({ content: { title: "修正後の説明会" } });
  });

  it("SEC-25 同じ申請を複数の管理者が同時に承認しても一方だけ確定し、公開と通知は1回だけ", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending" }] });
    const results = await Promise.all(["poc_school", "poc_a_mgr", "poc_s_mgr"].map((manager) =>
      decide(manager, requestId, { expectedVersion: 1, decision: "approve" })));
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    for (const result of results.filter(({ status }) => status === 409)) expectRejected(result, 409, result.body.error!.code);
    const winner = results.find(({ status }) => status === 200)!;
    expect(winner.body.data).toMatchObject({ state: "approved", version: 2 });
    expect(await requestRow(requestId)).toMatchObject({ status: "approved", version: 2 });
    expect(await eventRow(eventId)).toMatchObject({ version: 2 });
    expect(await notificationRows()).toHaveLength(1);

    // 承認と却下が同時に送られた場合も、どちらか一方だけが確定する。
    const other = await addEvent({ requests: [{ status: "pending" }] });
    const mixed = await Promise.all([
      decide("poc_school", other.requestIds[0], { expectedVersion: 1, decision: "approve" }),
      decide("poc_a_mgr", other.requestIds[0], { expectedVersion: 1, decision: "reject", reason: "重複のため" }),
    ]);
    expect(mixed.map(({ status }) => status).sort()).toEqual([200, 409]);
    const state = mixed.find(({ status }) => status === 200)!.body.data?.state;
    expect((await requestRow(other.requestIds[0])).status).toBe(state);
    expect((await eventRow(other.eventId)).public_revision_id === null).toBe(state === "rejected");
  });

  it("編集申請の承認は公開版を切り替え、強制非表示を解除しない", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({
      publishedStartsAt: jstDayStart(3), hidden: true, requests: [{ status: "pending" }],
    });
    expect((await requestDetail("poc_a_mgr", requestId)).body.data).toMatchObject({ kind: "edit", capabilities: { canReview: true } });
    expect((await decide("poc_a_mgr", requestId, { expectedVersion: 1, decision: "approve" })).body.data)
      .toMatchObject({ state: "approved" });
    const event = await eventRow(eventId);
    expect(event.public_revision_id).toBe((await requestRow(requestId)).revision_id);
    expect(event.forced_hidden_at).not.toBeNull();
    expectRejected(await publicDetail("poc_s002", eventId), 404, "NOT_FOUND");
  });

  it("終了・中止したイベントの編集申請は審査できず、終了した本体の申請は期限同期で取り下げる", async () => {
    const ended = await addEvent({ publishedStartsAt: jstDayStart(-2), requests: [{ status: "pending" }] });
    const result = await decide("poc_school", ended.requestIds[0], { expectedVersion: 1, decision: "approve" });
    expect(result.status).toBe(409);
    expect(await requestRow(ended.requestIds[0])).toMatchObject({ status: "withdrawn", withdrawal_reason: endedReason });
    expect((await eventRow(ended.eventId)).public_revision_id).not.toBe((await requestRow(ended.requestIds[0])).revision_id);

    // 一覧の取得でも同期し、承認待ちに終了した本体の申請を含めない。
    const another = await addEvent({ publishedStartsAt: jstDayStart(-2), requests: [{ status: "pending" }] });
    const pending = await requestList("poc_school");
    expect(pending.body.data?.items?.map((item) => item.id)).not.toContain(another.requestIds[0]);
    expect(await requestRow(another.requestIds[0])).toMatchObject({ status: "withdrawn" });

    // 中止済みの本体に残る申請（通常は中止と同時に取り下げ済み）も審査できない。
    const cancelled = await addEvent({ publishedStartsAt: jstDayStart(3), cancelled: true, requests: [{ status: "pending" }] });
    expect((await requestDetail("poc_school", cancelled.requestIds[0])).body.data?.capabilities).toMatchObject({ canReview: false });
    expectRejected(await decide("poc_school", cancelled.requestIds[0], { expectedVersion: 1, decision: "approve" }),
      409, "STATE_CONFLICT");
  });

  it("一覧取得時の期限同期は、複数のイベントがロックされていても待ち時間の合計を上限に収め、残りを見送る", async () => {
    const locked = await Promise.all(Array.from({ length: 4 }, () =>
      addEvent({ publishedStartsAt: jstDayStart(-2), requests: [{ status: "pending" }] })));
    const holder = new Pool({ connectionString: target.url.toString(), max: 1 });
    const client = await holder.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM events WHERE id = ANY($1::uuid[]) FOR UPDATE", [locked.map(({ eventId }) => eventId)]);
      for (const list of [() => requestList("poc_school"), () => eventList("poc_school")]) {
        const startedAt = Date.now();
        const result = await list();
        // 上限がなければ、ロック待ち（1回2秒）がイベントごとに積み重なり8秒以上かかる。
        expect(result.status).toBe(200);
        expect(Date.now() - startedAt).toBeLessThan(3_000);
      }
      for (const { requestIds: [requestId] } of locked) {
        expect(await requestRow(requestId)).toMatchObject({ status: "pending", version: 1 });
      }
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await holder.end();
    }
    // ロックが解放されれば、次の一覧取得で同期する。
    expect((await requestList("poc_school")).body.data?.items).toEqual([]);
    for (const { requestIds: [requestId] } of locked) {
      expect(await requestRow(requestId)).toMatchObject({ status: "withdrawn", withdrawal_reason: endedReason });
    }
  });

  it("期限同期のロック待ちの上限は1〜2000ミリ秒の整数だけを受け付ける", async () => {
    const { withdrawRequestsOfEndedEvents } = await import("../../src/events/request-expiry");
    const { db: database } = await import("../../src/db/client");
    for (const lockTimeoutMs of [0, 2_001, 1.5]) {
      await expect(withdrawRequestsOfEndedEvents(database, { eventId: randomUUID() }, { lockTimeoutMs })).rejects.toThrow();
    }
    expect(await withdrawRequestsOfEndedEvents(database, { eventId: randomUUID() }, { lockTimeoutMs: 100 })).toBe(0);
  });

  it("審査一覧は承認待ちを受付の古い順に返し、取り下げ済みは status=all の履歴にだけ含める", async () => {
    const { requestIds: [first] } = await addEvent({ requests: [{ status: "pending" }] });
    await target.client.query("UPDATE event_requests SET submitted_at = submitted_at - interval '1 hour' WHERE id = $1", [first]);
    const { requestIds: [withdrawn, rejected, second] } = await addEvent({
      author: "poc_a001", originKind: "alumni",
      requests: [{ status: "withdrawn" }, { status: "rejected" }, { status: "pending" }],
    });
    const pending = await requestList("poc_school");
    expect(pending.body.data?.items?.map((item) => item.id)).toEqual([first, second]);
    expect(pending.body.meta.page?.totalCount).toBe(2);
    expect(pending.text).not.toContain(secret);
    expect((await requestList("poc_school", "?status=rejected")).body.data?.items?.map((item) => item.id)).toEqual([rejected]);
    const all = await requestList("poc_school", "?status=all");
    expect(all.body.data?.items?.map((item) => item.id)).toEqual([second, rejected, withdrawn, first]);
    expect((await requestList("poc_school", "?status=all&kind=edit")).body.data?.items).toEqual([]);
    expect((await requestDetail("poc_a_mgr", withdrawn)).body.data).toMatchObject({
      status: "withdrawn", capabilities: { canReview: false },
    });
    expectRejected(await decide("poc_school", withdrawn, { expectedVersion: 1, decision: "approve" }), 409, "STATE_CONFLICT");
    expectRejected(await requestList("poc_school", "?status=withdrawn"), 400, "BAD_REQUEST");
  });

  it("管理権限のない利用者は一覧・詳細・審査を利用できず、存在しない申請は404", async () => {
    const { requestIds: [requestId] } = await addEvent({ author: "poc_a001", originKind: "alumni", requests: [{ status: "pending" }] });
    expectRejected(await requestList("poc_s002"), 403, "FORBIDDEN");
    expectRejected(await requestDetail("poc_s002", requestId), 403, "FORBIDDEN");
    expectRejected(await decide("poc_staff", requestId, { expectedVersion: 1, decision: "approve" }), 403, "FORBIDDEN");
    expectRejected(await requestDetail("poc_school", randomUUID()), 404, "NOT_FOUND");
    expectRejected(await decide("poc_school", randomUUID(), { expectedVersion: 1, decision: "approve" }), 404, "NOT_FOUND");
    expect(await requestRow(requestId)).toMatchObject({ status: "pending", version: 1 });
  });
});

describe("強制非表示・復元（API-AE-04〜06）", () => {
  it("SEC-23 理由が空欄でも強制非表示・復元でき、監査ログが必ず残る。投稿者へ個別通知しない（AC-04）", async () => {
    const { eventId } = await addEvent({ author: "poc_a001", originKind: "alumni", publishedStartsAt: jstDayStart(3) });
    const hidden = await changeVisibility("poc_s_mgr", eventId, { expectedVersion: 1, visibility: "hidden" });
    expect(hidden.body.data).toMatchObject({ resource: { type: "event", id: eventId }, state: "hidden", version: 2 });
    expectRejected(await publicDetail("poc_s002", eventId), 404, "NOT_FOUND");
    expect((await eventDetail("poc_s_mgr", eventId)).body.data).toMatchObject({
      publicationState: "hidden", capabilities: { canHide: false, canRestore: true },
    });
    const restored = await changeVisibility("poc_school", eventId, { expectedVersion: 2, visibility: "public", reason: "  " });
    expect(restored.body.data).toMatchObject({ state: "public", version: 3 });
    expect((await publicDetail("poc_s002", eventId)).status).toBe(200);
    const reasoned = await changeVisibility("poc_school", eventId, { expectedVersion: 3, visibility: "hidden", reason: "確認中のため" });
    expect(reasoned.body.data).toMatchObject({ state: "hidden", version: 4 });

    expect(await auditRows()).toEqual([
      { actor_id: id("poc_s_mgr"), action_type: "event.hidden", target_type: "event", target_id: eventId,
        before_state: { publicationState: "public", version: 1 }, after_state: { publicationState: "hidden", version: 2 },
        public_reason: null },
      { actor_id: id("poc_school"), action_type: "event.restored", target_type: "event", target_id: eventId,
        before_state: { publicationState: "hidden", version: 2 }, after_state: { publicationState: "public", version: 3 },
        public_reason: null },
      expect.objectContaining({ action_type: "event.hidden", public_reason: "確認中のため" }),
    ]);
    expect(await notificationRows()).toEqual([]);
  });

  it("SEC-13 中止済み・終了済みのイベントを強制非表示・復元しても、開催状態は維持される（AC-03）", async () => {
    const cancelled = await addEvent({ publishedStartsAt: jstDayStart(3), cancelled: true });
    const ended = await addEvent({ publishedStartsAt: jstDayStart(-2) });
    for (const { eventId } of [cancelled, ended]) {
      expect((await changeVisibility("poc_a_mgr", eventId, { expectedVersion: 1, visibility: "hidden" })).status).toBe(200);
      expect((await changeVisibility("poc_a_mgr", eventId, { expectedVersion: 2, visibility: "public" })).status).toBe(200);
    }
    expect(await eventRow(cancelled.eventId)).toMatchObject({ forced_hidden_at: null, cancellation_reason: "雨天のため" });
    expect((await eventRow(cancelled.eventId)).cancelled_at).not.toBeNull();
    expect((await publicDetail("poc_s002", cancelled.eventId)).body.data).toMatchObject({
      holdingState: "cancelled", cancellationReason: "雨天のため",
    });
    expect((await eventDetail("poc_school", cancelled.eventId)).body.data).toMatchObject({
      publicationState: "public", holdingState: "cancelled", cancellationReason: "雨天のため",
    });
    expect((await publicDetail("poc_s002", ended.eventId)).body.data).toMatchObject({ holdingState: "ended" });
  });

  it("AC-03 職員主催のイベントは学校管理者だけが操作でき、強制非表示中は学校管理者だけが取得できる", async () => {
    const { eventId } = await addEvent({ author: "poc_staff", originKind: "staff", publishedStartsAt: jstDayStart(3) });
    expect((await eventDetail("poc_a_mgr", eventId)).body.data?.capabilities).toMatchObject({ canHide: false, canRestore: false });
    for (const manager of ["poc_a_mgr", "poc_staff_mgr"]) {
      expectRejected(await changeVisibility(manager, eventId, { expectedVersion: 1, visibility: "hidden" }), 403, "FORBIDDEN");
    }
    expect((await changeVisibility("poc_school", eventId, { expectedVersion: 1, visibility: "hidden" })).status).toBe(200);
    expectRejected(await eventDetail("poc_a_mgr", eventId), 404, "NOT_FOUND");
    expectRejected(await changeVisibility("poc_a_mgr", eventId, { expectedVersion: 2, visibility: "public" }), 404, "NOT_FOUND");
    expect((await eventList("poc_a_mgr")).body.data?.items?.map((item) => item.id)).not.toContain(eventId);
    expect((await eventList("poc_school", "?publicationState=hidden")).body.data?.items?.map((item) => item.id)).toEqual([eventId]);
    expect((await changeVisibility("poc_school", eventId, { expectedVersion: 2, visibility: "public" })).status).toBe(200);
    expect(await auditRows()).toHaveLength(2);
  });

  it("在校生兼アプリ管理者は自分が主催するイベントも強制非表示・復元できる", async () => {
    const { eventId } = await addEvent({ author: "poc_s_mgr", publishedStartsAt: jstDayStart(3) });
    expect((await changeVisibility("poc_s_mgr", eventId, { expectedVersion: 1, visibility: "hidden" })).status).toBe(200);
    expect((await changeVisibility("poc_s_mgr", eventId, { expectedVersion: 2, visibility: "public" })).status).toBe(200);
  });

  it("同じ状態への変更・旧版は競合、未公開のイベントは404で、監査ログを残さない", async () => {
    const { eventId } = await addEvent({ publishedStartsAt: jstDayStart(3) });
    const unpublished = await addEvent({ requests: [{ status: "pending" }] });
    expectRejected(await changeVisibility("poc_school", eventId, { expectedVersion: 1, visibility: "public" }), 409, "STATE_CONFLICT");
    expectRejected(await changeVisibility("poc_school", eventId, { expectedVersion: 2, visibility: "hidden" }), 409, "VERSION_CONFLICT");
    expectRejected(await changeVisibility("poc_school", unpublished.eventId, { expectedVersion: 1, visibility: "hidden" }),
      404, "NOT_FOUND");
    expectRejected(await eventDetail("poc_school", unpublished.eventId), 404, "NOT_FOUND");
    expectRejected(await changeVisibility("poc_school", eventId, { expectedVersion: 1, visibility: "hidden", sourceCaseId: randomUUID() }),
      422, "VALIDATION_FAILED");
    expect(await auditRows()).toEqual([]);
  });

  it("公開管理一覧は取得できる公開済みの本体を作成の新しい順に返し、公開状態で絞り込める", async () => {
    const older = await addEvent({ publishedStartsAt: jstDayStart(3), requests: [{ status: "pending" }] });
    await target.client.query("UPDATE events SET created_at = now() - interval '1 hour' WHERE id = $1", [older.eventId]);
    const hidden = await addEvent({ publishedStartsAt: jstDayStart(4), hidden: true });
    await addEvent({ requests: [{ status: "pending" }] });
    const all = await eventList("poc_a_mgr");
    expect(all.body.data?.items?.map((item) => item.id)).toEqual([hidden.eventId, older.eventId]);
    expect(all.body.meta.page?.totalCount).toBe(2);
    expect(all.text).not.toContain(secret);
    expect(all.body.data?.items?.[1]).toMatchObject({
      title: "公開題名", publicationState: "public", holdingState: "scheduled",
      pendingRequest: { id: older.requestIds[0], kind: "edit" }, latestRequestStatus: "pending",
      capabilities: { canHide: true, canRestore: false },
    });
    expect((await eventList("poc_a_mgr", "?publicationState=public")).body.data?.items?.map((item) => item.id))
      .toEqual([older.eventId]);
    expectRejected(await eventList("poc_a_mgr", "?state=hidden"), 400, "BAD_REQUEST");
    expectRejected(await eventList("poc_s001"), 403, "FORBIDDEN");
  });

  it("Issue #141 画面の一覧には主催者・主催区分・開催日時を添え、API の応答には含めない", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({
      author: "poc_a001", originKind: "alumni", publishedStartsAt: jstDayStart(3), requests: [{ status: "pending" }], hidden: true,
    });
    const { rows: [profile] } = await target.client.query<{ name: string }>(
      `SELECT r.display_name AS name FROM profiles p JOIN profile_revisions r ON r.id = p.current_revision_id WHERE p.user_id = $1`,
      [id("poc_a001")]);
    const author = { userId: id("poc_a001"), displayName: profile.name };
    const { readAdmin } = await import("../../src/auth/admin");
    const {
      listAdminEventRequests, listAdminEvents, loadAdminEventRequestScreen, parseAdminEventQuery, parseAdminEventRequestQuery,
    } = await import("../../src/events/admin");
    const { db: database } = await import("../../src/db/client");
    const now = new Date();
    const read = <T>(load: Parameters<typeof readAdmin<T>>[2]) => readAdmin(database, id("poc_school"), load);

    const requests = await read((tx, viewer) =>
      listAdminEventRequests(tx, viewer, parseAdminEventRequestQuery(new URL("http://app/admin/events")), now));
    expect(requests.page.totalCount).toBe(1);
    expect(requests.data.items).toEqual([expect.objectContaining({
      applicant: expect.objectContaining(author), originKind: "alumni", startsAt: jstDayStart(5), endsAt: null, canReview: true,
    })]);
    const events = await read((tx, viewer) =>
      listAdminEvents(tx, viewer, parseAdminEventQuery(new URL("http://app/admin/events")), now));
    expect(events.data.items).toEqual([expect.objectContaining({ author: expect.objectContaining(author), endsAt: null })]);
    expect(await read((tx, viewer) => loadAdminEventRequestScreen(tx, viewer, requestId, now, eventId)))
      .toMatchObject({ originKind: "alumni", publicationState: "hidden", request: { id: requestId } });

    const api = [await requestList("poc_school"), await eventList("poc_school"), await requestDetail("poc_school", requestId)];
    for (const { body: { data } } of api.slice(0, 2)) {
      expect(data?.items).toHaveLength(1);
      for (const name of ["applicant", "author", "endsAt"]) expect(data?.items?.[0]).not.toHaveProperty(name);
    }
    for (const name of ["originKind", "publicationState", "request"]) expect(api[2].body.data).not.toHaveProperty(name);

    // 非表示のプロフィールの氏名は、画面の一覧にも出さない。
    await target.client.query("UPDATE community_users SET profile_state = 'hidden' WHERE user_id = $1", [id("poc_a001")]);
    try {
      const hidden = await read((tx, viewer) =>
        listAdminEvents(tx, viewer, parseAdminEventQuery(new URL("http://app/admin/events")), now));
      expect(hidden.page.totalCount).toBe(1);
      expect(hidden.data.items[0].author.displayName).not.toBe(profile.name);
    } finally {
      await target.client.query("UPDATE community_users SET profile_state = 'public' WHERE user_id = $1", [id("poc_a001")]);
    }
  });

  it("PR #150 プロフィールのない主催者の申請・イベントも、審査一覧と公開管理一覧に残り、件数と行がそろう", async () => {
    const userId = `no-profile-${randomUUID()}`;
    await target.client.query('INSERT INTO "user" (id, name, email) VALUES ($1, $1, $2)', [userId, `${userId}@example.invalid`]);
    await target.client.query("INSERT INTO community_users (user_id, base_role) VALUES ($1, 'student')", [userId]);
    ids.set(userId, userId);
    const { eventId, requestIds: [requestId] } = await addEvent({
      author: userId, publishedStartsAt: jstDayStart(3), requests: [{ status: "pending" }],
    });
    for (const [list, expected] of [[requestList, requestId], [eventList, eventId]] as const) {
      const { body } = await list("poc_school");
      expect(body.data?.items?.map((item) => item.id)).toEqual([expected]);
      expect(body.meta.page?.totalCount).toBe(1);
    }
    const { readAdmin } = await import("../../src/auth/admin");
    const { listAdminEvents, parseAdminEventQuery } = await import("../../src/events/admin");
    const { db: database } = await import("../../src/db/client");
    const { data } = await readAdmin(database, id("poc_school"), (tx, viewer) =>
      listAdminEvents(tx, viewer, parseAdminEventQuery(new URL("http://app/admin/events")), new Date()));
    expect(data.items[0].author).toEqual({ userId, displayName: "非公開ユーザー" });
  });
});
