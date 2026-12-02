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
const cancelledReason = "開催中止に伴い、自動で取り下げました。";
const endedReason = "開催終了に伴い、自動で取り下げました。";

let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;
let ids: Map<string, string>;
let cancellationRoute: typeof import("../../src/app/api/v1/events/[eventId]/cancellation/route");
let revisionsRoute: typeof import("../../src/app/api/v1/events/[eventId]/revisions/route");
let eventRoute: typeof import("../../src/app/api/v1/events/[eventId]/route");
let myEventRoute: typeof import("../../src/app/api/v1/me/events/[eventId]/route");
let myEventsRoute: typeof import("../../src/app/api/v1/me/events/route");
let requestRoute: typeof import("../../src/app/api/v1/me/event-requests/[requestId]/route");
let withdrawalRoute: typeof import("../../src/app/api/v1/me/event-requests/[requestId]/withdrawal/route");
let ipCounter = 0;
const cookies = new Map<string, string>();

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString(), max: 5 });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-event-cancellation-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  credentials = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8")) as Record<string, string>;
  const { rows } = await target.client.query<{ id: string; username: string }>(
    'SELECT id, username FROM "user" WHERE username IS NOT NULL',
  );
  ids = new Map(rows.map(({ id, username }) => [username, id]));
  cancellationRoute = await import("../../src/app/api/v1/events/[eventId]/cancellation/route");
  revisionsRoute = await import("../../src/app/api/v1/events/[eventId]/revisions/route");
  eventRoute = await import("../../src/app/api/v1/events/[eventId]/route");
  myEventRoute = await import("../../src/app/api/v1/me/events/[eventId]/route");
  myEventsRoute = await import("../../src/app/api/v1/me/events/route");
  requestRoute = await import("../../src/app/api/v1/me/event-requests/[requestId]/route");
  withdrawalRoute = await import("../../src/app/api/v1/me/event-requests/[requestId]/withdrawal/route");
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

type Body = {
  data?: Record<string, unknown> & {
    resource?: { type: string; id: string }; state?: string; version?: number | null;
    capabilities?: Record<string, boolean>; pendingRequest?: { id: string } | null;
    items?: { id: string; pendingRequest: unknown; capabilities: Record<string, boolean> }[];
  };
  error?: { code: string; fields?: { path: string; code: string }[] };
  meta: { replayed?: true };
};

async function parse(response: Response) {
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) as Body };
}

async function mutationHeaders(username: string | null, key: string) {
  return {
    ...(username ? { Cookie: await cookieFor(username) } : {}),
    Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key,
  };
}

const eventParams = (eventId: string) => ({ params: Promise.resolve({ eventId }) });
const requestParams = (requestId: string) => ({ params: Promise.resolve({ requestId }) });

async function cancel(username: string | null, eventId: string, body: unknown, key: string = randomUUID()) {
  return parse(await cancellationRoute.POST(new Request(`${origin}/api/v1/events/${eventId}/cancellation`, {
    method: "POST", headers: await mutationHeaders(username, key), body: JSON.stringify(body),
  }), eventParams(eventId)));
}

async function revise(username: string, eventId: string, body: unknown) {
  return parse(await revisionsRoute.POST(new Request(`${origin}/api/v1/events/${eventId}/revisions`, {
    method: "POST", headers: await mutationHeaders(username, randomUUID()), body: JSON.stringify(body),
  }), eventParams(eventId)));
}

async function withdraw(username: string, requestId: string, body: unknown) {
  return parse(await withdrawalRoute.POST(new Request(`${origin}/api/v1/me/event-requests/${requestId}/withdrawal`, {
    method: "POST", headers: await mutationHeaders(username, randomUUID()), body: JSON.stringify(body),
  }), requestParams(requestId)));
}

async function myEvent(username: string, eventId: string) {
  return parse(await myEventRoute.GET(new Request(`${origin}/api/v1/me/events/${eventId}`, {
    headers: { Cookie: await cookieFor(username) },
  }), eventParams(eventId)));
}

async function myEvents(username: string, query = "") {
  return parse(await myEventsRoute.GET(new Request(`${origin}/api/v1/me/events${query}`, {
    headers: { Cookie: await cookieFor(username) },
  }), { params: Promise.resolve({}) }));
}

async function requestDetail(username: string, requestId: string) {
  return parse(await requestRoute.GET(new Request(`${origin}/api/v1/me/event-requests/${requestId}`, {
    headers: { Cookie: await cookieFor(username) },
  }), requestParams(requestId)));
}

async function publicDetail(username: string, eventId: string) {
  return parse(await eventRoute.GET(new Request(`${origin}/api/v1/events/${eventId}`, {
    headers: { Cookie: await cookieFor(username) },
  }), eventParams(eventId)));
}

/** 今日（JST）の開始時刻から日数をずらした UTC の ISO 文字列。 */
function jstDayStart(offsetDays: number) {
  const jstDay = Math.floor((Date.now() + jstOffset) / day);
  return new Date((jstDay + offsetDays) * day - jstOffset).toISOString();
}

function content(overrides: Record<string, unknown> = {}) {
  return {
    title: "編集後の説明会",
    description: "編集後の概要",
    startsAt: new Date(Date.parse(jstDayStart(7)) + 10 * 60 * 60 * 1_000).toISOString(),
    endsAt: null,
    format: "in_person",
    venue: "体育館",
    participationInfo: null,
    externalUrl: null,
    ...overrides,
  };
}

type Fixture = {
  author?: string;
  /** 公開版の日時。省略すると未公開の本体にする。 */
  published?: { startsAt?: string; endsAt?: string | null };
  hidden?: boolean;
  /** 申請の種類と状態。公開済みなら edit、未公開なら new。 */
  requests?: ("pending" | "rejected" | "withdrawn" | "approved")[];
};

/** イベント・版・申請を直接作成する。申請は配列の順に受付日時が新しくなる。 */
async function addEvent(fixture: Fixture) {
  const { rows: [event] } = await target.client.query<{ id: string }>(`
    INSERT INTO events (author_id, origin_kind, forced_hidden_at)
    VALUES ($1, 'student', CASE WHEN $2 THEN now() END) RETURNING id`,
  [id(fixture.author ?? "poc_s001"), fixture.hidden ?? false]);
  let revisionNo = 0;
  async function addRevision(title: string, startsAt: string, endsAt: string | null = null) {
    const { rows: [row] } = await target.client.query<{ id: string }>(`
      INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, ends_at, format, venue)
      VALUES ($1, $2, $3, '本文', $4, $5, 'in_person', '会場') RETURNING id`,
    [event.id, ++revisionNo, title, startsAt, endsAt]);
    return row.id;
  }
  if (fixture.published) {
    const revisionId = await addRevision("公開題名", fixture.published.startsAt ?? jstDayStart(3), fixture.published.endsAt ?? null);
    await target.client.query("UPDATE events SET public_revision_id = $2, first_published_at = now() WHERE id = $1", [event.id, revisionId]);
  }
  const requestIds: string[] = [];
  for (const [index, status] of (fixture.requests ?? []).entries()) {
    const revisionId = await addRevision(`申請題名${index + 1} ${secret}`, jstDayStart(5));
    const decided = status === "approved" || status === "rejected";
    const { rows: [row] } = await target.client.query<{ id: string }>(`
      INSERT INTO event_requests (event_id, revision_id, request_kind, status, submitted_at, decided_at, reviewer_id, decision_reason)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN $5::timestamptz + interval '1 minute' END, CASE WHEN $6 THEN $7 END,
        CASE WHEN $4 = 'rejected' THEN '日程を見直してください' END)
      RETURNING id`,
    [event.id, revisionId, fixture.published ? "edit" : "new", status,
      new Date(Date.now() - day + index * 60_000).toISOString(), decided, id("poc_school")]);
    requestIds.push(row.id);
  }
  return { eventId: event.id, requestIds };
}

/** 開催終了済み（昨日開始・終了日時なし）の公開本体。 */
const endedPublication = () => ({ startsAt: jstDayStart(-2) });

async function eventRow(eventId: string) {
  const { rows: [row] } = await target.client.query<{
    version: number; cancelled_at: Date | null; cancellation_reason: string | null; forced_hidden_at: Date | null;
    public_revision_id: string | null; updated_at: Date;
  }>("SELECT version, cancelled_at, cancellation_reason, forced_hidden_at, public_revision_id, updated_at FROM events WHERE id = $1", [eventId]);
  return row;
}

async function requestRow(requestId: string) {
  const { rows: [row] } = await target.client.query<{ status: string; version: number; withdrawal_reason: string | null }>(
    "SELECT status, version, withdrawal_reason FROM event_requests WHERE id = $1", [requestId]);
  return row;
}

async function auditRows() {
  const { rows } = await target.client.query<{
    actor_id: string | null; system_action: boolean; action_type: string; target_type: string; target_id: string;
    before_state: unknown; after_state: unknown; public_reason: string | null;
  }>("SELECT actor_id, system_action, action_type, target_type, target_id, before_state, after_state, public_reason FROM audit_logs ORDER BY created_at, id");
  return rows;
}

async function counts() {
  const { rows: [row] } = await target.client.query<{ revisions: number; requests: number; notifications: number; audits: number }>(`
    SELECT (SELECT count(*) FROM event_revisions)::int AS revisions, (SELECT count(*) FROM event_requests)::int AS requests,
      (SELECT count(*) FROM notifications)::int AS notifications, (SELECT count(*) FROM audit_logs)::int AS audits`);
  return row;
}

/** 指定したセッション（ロックを持つ側）にブロックされて、ロックを待っているセッションの数。 */
async function lockWaiters(holderPid: number) {
  const { rows: [row] } = await target.client.query<{ waiters: number }>(
    "SELECT count(*)::int AS waiters FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))", [holderPid]);
  return row.waiters;
}

function expectRejected(result: Awaited<ReturnType<typeof parse>>, status: number, code: string) {
  expect([result.status, result.body.error?.code]).toEqual([status, code]);
  expect(result.text).not.toContain(secret);
}

describe("主催者による中止（API-EV-12）", () => {
  it("AC-05 中止すると状態と理由を確定し、審査中の編集申請を同時に取り下げる。通知はしない", async () => {
    const { eventId, requestIds: [rejectedId, pendingId] } = await addEvent({ published: {}, requests: ["rejected", "pending"] });
    const key = randomUUID();
    const { status, body } = await cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: true, reason: "雨天のため" }, key);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ resource: { type: "event", id: eventId }, version: 2, state: "cancelled" });
    expect(await eventRow(eventId)).toMatchObject({ version: 2, cancellation_reason: "雨天のため", forced_hidden_at: null });
    expect((await eventRow(eventId)).cancelled_at).not.toBeNull();
    expect(await requestRow(pendingId)).toEqual({ status: "withdrawn", version: 2, withdrawal_reason: cancelledReason });
    expect(await requestRow(rejectedId)).toMatchObject({ status: "rejected", version: 1, withdrawal_reason: null });
    expect(await counts()).toMatchObject({ notifications: 0, audits: 0 });

    // 一般詳細・本人詳細で中止状態と理由を確認でき、以後の操作はすべてできない。
    expect((await publicDetail("poc_s002", eventId)).body.data).toMatchObject({ holdingState: "cancelled", cancellationReason: "雨天のため" });
    const managed = (await myEvent("poc_s001", eventId)).body.data;
    expect(managed).toMatchObject({ holdingState: "cancelled", cancellationReason: "雨天のため", pendingRequest: null });
    expect(managed?.capabilities).toMatchObject({ canEdit: false, canCancel: false, canWithdraw: false, canResubmit: false });
    expect((await requestDetail("poc_s001", pendingId)).body.data).toMatchObject({
      status: "withdrawn", withdrawalReason: cancelledReason,
      capabilities: { canEdit: false, canWithdraw: false, canResubmit: false },
    });

    // 再送は同じ結果を返し、中止状態・理由は変更できない。
    const replay = await cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: true, reason: "雨天のため" }, key);
    expect([replay.status, replay.body.meta.replayed, replay.body.data?.version]).toEqual([200, true, 2]);
    expectRejected(await cancel("poc_s001", eventId, { expectedVersion: 2, confirmed: true, reason: "別の理由" }), 409, "STATE_CONFLICT");
    expectRejected(await revise("poc_s001", eventId, { expectedVersion: 2, content: content() }), 409, "STATE_CONFLICT");
    expect(await eventRow(eventId)).toMatchObject({ version: 2, cancellation_reason: "雨天のため" });
  });

  it("中止理由は任意で、省略・空白だけなら理由なしで中止する", async () => {
    const omitted = await addEvent({ published: {} });
    const blank = await addEvent({ published: {} });
    expect((await cancel("poc_s001", omitted.eventId, { expectedVersion: 1, confirmed: true })).status).toBe(200);
    expect((await cancel("poc_s001", blank.eventId, { expectedVersion: 1, confirmed: true, reason: " \n " })).status).toBe(200);
    for (const { eventId } of [omitted, blank]) {
      expect(await eventRow(eventId)).toMatchObject({ cancellation_reason: null });
      expect((await publicDetail("poc_s002", eventId)).body.data).toMatchObject({ holdingState: "cancelled", cancellationReason: null });
    }
  });

  it("SEC-11 強制非表示中のイベントも終了前なら主催者が中止でき、強制非表示は解除しない", async () => {
    const { eventId } = await addEvent({ published: {}, hidden: true });
    expect((await myEvent("poc_s001", eventId)).body.data?.capabilities).toMatchObject({ canCancel: true, canEdit: true });
    expect((await cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: true })).body.data).toMatchObject({ state: "cancelled" });
    expect((await eventRow(eventId)).forced_hidden_at).not.toBeNull();
    expectRejected(await publicDetail("poc_s002", eventId), 404, "NOT_FOUND");
    expect((await myEvent("poc_s001", eventId)).body.data).toMatchObject({ publicationState: "hidden", holdingState: "cancelled" });
  });

  it("SEC-12 開催終了したイベントは主催者が編集・中止できない", async () => {
    const { eventId } = await addEvent({ published: endedPublication() });
    expect((await myEvent("poc_s001", eventId)).body.data?.capabilities).toMatchObject({ canCancel: false, canEdit: false });
    expectRejected(await cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: true }), 409, "STATE_CONFLICT");
    expectRejected(await revise("poc_s001", eventId, { expectedVersion: 1, content: content() }), 409, "STATE_CONFLICT");
    expect(await eventRow(eventId)).toMatchObject({ version: 1, cancelled_at: null });
  });

  it("旧版は競合、未公開・他人・存在しないイベントは区別せず404で、何も変えない", async () => {
    const own = await addEvent({ published: {} });
    const unpublished = await addEvent({ requests: ["pending"] });
    const others = await addEvent({ author: "poc_s002", published: {}, requests: ["pending"] });
    const before = await counts();
    expectRejected(await cancel("poc_s001", own.eventId, { expectedVersion: 2, confirmed: true }), 409, "VERSION_CONFLICT");
    for (const eventId of [unpublished.eventId, others.eventId, randomUUID()]) {
      expectRejected(await cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: true }), 404, "NOT_FOUND");
    }
    expect(await counts()).toEqual(before);
    expect(await eventRow(others.eventId)).toMatchObject({ version: 1, cancelled_at: null });
    expect(await requestRow(others.requestIds[0])).toMatchObject({ status: "pending", version: 1 });
  });

  it("他人のイベントが別の処理でロックされていても、ロックを待たずに404を返す", async () => {
    const { eventId } = await addEvent({ author: "poc_s002", published: {} });
    const holder = new Pool({ connectionString: target.url.toString(), max: 1 });
    const client = await holder.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM events WHERE id = $1 FOR UPDATE", [eventId]);
      const started = Date.now();
      expectRejected(await cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: true }), 404, "NOT_FOUND");
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await holder.end();
    }
  });

  it("最終確認がない・理由が長すぎる入力は422、未認証は401、プロフィール非表示中は403", async () => {
    const { eventId } = await addEvent({ published: {} });
    expect((await cancel("poc_s001", eventId, { expectedVersion: 1 })).status).toBe(422);
    expect((await cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: false })).status).toBe(422);
    expect((await cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: true, reason: "あ".repeat(1001) })).status).toBe(422);
    expect((await cancel(null, eventId, { expectedVersion: 1, confirmed: true })).status).toBe(401);
    const hidden = await addEvent({ author: "poc_hidden", published: {} });
    expectRejected(await cancel("poc_hidden", hidden.eventId, { expectedVersion: 1, confirmed: true }), 403, "PROFILE_WRITE_RESTRICTED");
    expect((await myEvent("poc_hidden", hidden.eventId)).body.data?.capabilities).toMatchObject({ canCancel: false });
    expect(await eventRow(eventId)).toMatchObject({ version: 1, cancelled_at: null });
    expect(await eventRow(hidden.eventId)).toMatchObject({ version: 1, cancelled_at: null });
  });
});

describe("開催終了による編集申請の自動取り下げ（期限同期）", () => {
  it("AC-05 本人の読み取りの前に、終了した本体の審査中の編集申請をシステム処理として取り下げて記録する", async () => {
    const ended = await addEvent({ published: endedPublication(), requests: ["pending"] });
    const scheduled = await addEvent({ published: {}, requests: ["pending"] });
    const unpublished = await addEvent({ requests: ["pending"] });
    const othersEnded = await addEvent({ author: "poc_s002", published: endedPublication(), requests: ["pending"] });
    const updatedAt = (await eventRow(ended.eventId)).updated_at;

    const managed = (await myEvent("poc_s001", ended.eventId)).body.data;
    expect(managed).toMatchObject({ version: 2, holdingState: "ended", pendingRequest: null });
    expect(managed?.capabilities).toMatchObject({ canEdit: false, canCancel: false, canWithdraw: false, canResubmit: false });
    expect(await requestRow(ended.requestIds[0])).toEqual({ status: "withdrawn", version: 2, withdrawal_reason: endedReason });
    // 利用者の操作ではないため、更新日時（一覧の並び）は変えない。
    expect((await eventRow(ended.eventId)).updated_at).toEqual(updatedAt);
    expect(await auditRows()).toEqual([{
      actor_id: null, system_action: true, action_type: "event_request.auto_withdrawn", target_type: "event_request",
      target_id: ended.requestIds[0], before_state: { status: "pending", version: 1 },
      after_state: { status: "withdrawn", version: 2 }, public_reason: endedReason,
    }]);
    expect((await requestDetail("poc_s001", ended.requestIds[0])).body.data).toMatchObject({
      status: "withdrawn", withdrawalReason: endedReason, capabilities: { canEdit: false, canWithdraw: false },
    });

    // 開催予定・未公開の申請と、他人のイベントは同期の対象外。もう一度読んでも重ねて記録しない。
    for (const requestId of [scheduled.requestIds[0], unpublished.requestIds[0], othersEnded.requestIds[0]]) {
      expect(await requestRow(requestId)).toMatchObject({ status: "pending", version: 1 });
    }
    await myEvents("poc_s001");
    expect(await auditRows()).toHaveLength(1);
    expect(await counts()).toMatchObject({ notifications: 0 });
  });

  it("一覧の取得でも同期し、審査中の絞り込みに終了した本体の申請を含めない", async () => {
    const ended = await addEvent({ published: endedPublication(), requests: ["pending"] });
    const scheduled = await addEvent({ published: {}, requests: ["pending"] });
    const { body } = await myEvents("poc_s001", "?state=pending");
    expect(body.data?.items?.map((item) => item.id)).toEqual([scheduled.eventId]);
    expect(await requestRow(ended.requestIds[0])).toMatchObject({ status: "withdrawn", withdrawal_reason: endedReason });
  });

  it("後続の操作が拒否されても同期は確定し、本人の取り下げとしては記録しない", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ published: endedPublication(), requests: ["pending"] });
    // 同期で申請の版が進むため、表示時点の版での取り下げは競合になる。
    expectRejected(await withdraw("poc_s001", requestId, { expectedVersion: 1 }), 409, "VERSION_CONFLICT");
    expect(await requestRow(requestId)).toEqual({ status: "withdrawn", version: 2, withdrawal_reason: endedReason });
    expect(await eventRow(eventId)).toMatchObject({ version: 2 });
    expect(await auditRows()).toHaveLength(1);
    // 同期後の版を指定しても、終了した本体の編集・中止はできない。
    expectRejected(await cancel("poc_s001", eventId, { expectedVersion: 2, confirmed: true }), 409, "STATE_CONFLICT");
  });

  it("本体がロックされていて同期できないときは見送り、読み取りは待たずに返す", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ published: endedPublication(), requests: ["pending"] });
    const holder = new Pool({ connectionString: target.url.toString(), max: 1 });
    const client = await holder.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM events WHERE id = $1 FOR UPDATE", [eventId]);
      const result = await myEvent("poc_s001", eventId);
      expect(result.status).toBe(200);
      // 同期前の pending は残るが、終了した本体の申請なので取り下げ・修正の操作は示さない。
      expect(result.body.data?.capabilities).toMatchObject({ canWithdraw: false, canCancel: false });
      expect(await requestRow(requestId)).toMatchObject({ status: "pending", version: 1 });
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await holder.end();
    }
    await myEvent("poc_s001", eventId);
    expect(await requestRow(requestId)).toMatchObject({ status: "withdrawn", withdrawal_reason: endedReason });
  });

  it.each([
    { label: "現在の版", stale: false, code: "STATE_CONFLICT" },
    { label: "古い画面の版", stale: true, code: "VERSION_CONFLICT" },
  ])("中止がロックを待つ間に開催が終了したら、409 を返す前に編集申請を自動取り下げして記録する（ロック待ち中の終了・$label）", async ({ stale, code }) => {
    // 前処理の同期の時点では開催中で、ロックを待つ間に終了する本体。
    const endsAt = Date.now() + 1_000;
    const { eventId, requestIds: [requestId] } = await addEvent({
      published: { startsAt: jstDayStart(0), endsAt: new Date(endsAt).toISOString() }, requests: ["pending"],
    });
    // 古い画面からの要求は、表示後に本体の版が進んでいる（送る版は1のまま）。
    if (stale) await target.client.query("UPDATE events SET version = 2 WHERE id = $1", [eventId]);
    const holder = new Pool({ connectionString: target.url.toString(), max: 1 });
    const client = await holder.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM events WHERE id = $1 FOR UPDATE", [eventId]);
      const { rows: [{ pid: holderPid }] } = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      const pending = cancel("poc_s001", eventId, { expectedVersion: 1, confirmed: true });
      // 終了時刻より前に、中止がこの本体の行ロックを待ち始めたことを確認する。終了前に待ち始めたなら、
      // 前処理の同期はこの本体を候補にしておらず、待っているのは中止の処理（狙った経路）だけになる。
      await expect.poll(() => lockWaiters(holderPid), { timeout: endsAt - Date.now(), interval: 20 }).toBe(1);
      expect(Date.now()).toBeLessThan(endsAt);
      // 待っている間に終了時刻を過ぎてから、ロック待ちの上限（2秒）より前に解放する。
      await new Promise((resolve) => setTimeout(resolve, endsAt + 200 - Date.now()));
      await client.query("ROLLBACK");
      expectRejected(await pending, 409, code);
    } finally {
      client.release();
      await holder.end();
    }
    expect(await eventRow(eventId)).toMatchObject({ version: stale ? 3 : 2, cancelled_at: null });
    expect(await requestRow(requestId)).toEqual({ status: "withdrawn", version: 2, withdrawal_reason: endedReason });
    expect(await auditRows()).toMatchObject([{ action_type: "event_request.auto_withdrawn", target_id: requestId, system_action: true }]);
  });

  it("一般の詳細の閲覧でも、閲覧できるイベントの期限同期を行う。強制非表示のイベントは一般の閲覧から同期しない", async () => {
    const visible = await addEvent({ published: endedPublication(), requests: ["pending"] });
    const hidden = await addEvent({ published: endedPublication(), hidden: true, requests: ["pending"] });
    expect((await publicDetail("poc_s002", visible.eventId)).body.data).toMatchObject({ holdingState: "ended" });
    expect(await requestRow(visible.requestIds[0])).toEqual({ status: "withdrawn", version: 2, withdrawal_reason: endedReason });
    expectRejected(await publicDetail("poc_s002", hidden.eventId), 404, "NOT_FOUND");
    expect(await requestRow(hidden.requestIds[0])).toMatchObject({ status: "pending", version: 1 });
    expect(await auditRows()).toHaveLength(1);
  });

  it("対象が分かる読み取りではそのイベントだけを同期し、別のイベントのロックで見送らない", async () => {
    const viewed = await addEvent({ published: endedPublication(), requests: ["pending"] });
    const locked = await addEvent({ published: endedPublication(), requests: ["pending"] });
    const holder = new Pool({ connectionString: target.url.toString(), max: 1 });
    const client = await holder.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM events WHERE id = $1 FOR UPDATE", [locked.eventId]);
      const started = Date.now();
      expect((await myEvent("poc_s001", viewed.eventId)).body.data).toMatchObject({ pendingRequest: null });
      expect((await requestDetail("poc_s001", viewed.requestIds[0])).body.data).toMatchObject({ status: "withdrawn" });
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(await requestRow(locked.requestIds[0])).toMatchObject({ status: "pending", version: 1 });
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await holder.end();
    }
  });
});
