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

let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;
let ids: Map<string, string>;
let requestRoute: typeof import("../../src/app/api/v1/me/event-requests/[requestId]/route");
let withdrawalRoute: typeof import("../../src/app/api/v1/me/event-requests/[requestId]/withdrawal/route");
let resubmissionRoute: typeof import("../../src/app/api/v1/me/event-requests/[requestId]/resubmission/route");
let eventRoute: typeof import("../../src/app/api/v1/events/[eventId]/route");
let ipCounter = 0;
const cookies = new Map<string, string>();

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString(), max: 5 });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-event-requests-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  credentials = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8")) as Record<string, string>;
  const { rows } = await target.client.query<{ id: string; username: string }>(
    'SELECT id, username FROM "user" WHERE username IS NOT NULL',
  );
  ids = new Map(rows.map(({ id, username }) => [username, id]));
  requestRoute = await import("../../src/app/api/v1/me/event-requests/[requestId]/route");
  withdrawalRoute = await import("../../src/app/api/v1/me/event-requests/[requestId]/withdrawal/route");
  resubmissionRoute = await import("../../src/app/api/v1/me/event-requests/[requestId]/resubmission/route");
  eventRoute = await import("../../src/app/api/v1/events/[eventId]/route");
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
  data?: Record<string, unknown> & {
    resource?: { type: string; id: string }; state?: string; version?: number | null;
    capabilities?: Record<string, boolean>; content?: Record<string, unknown>;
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

const params = (requestId: string) => ({ params: Promise.resolve({ requestId }) });

async function modify(username: string | null, requestId: string, body: unknown, key: string = randomUUID()) {
  return parse(await requestRoute.PATCH(new Request(`${origin}/api/v1/me/event-requests/${requestId}`, {
    method: "PATCH", headers: await mutationHeaders(username, key), body: JSON.stringify(body),
  }), params(requestId)));
}

async function withdraw(username: string | null, requestId: string, body: unknown, key: string = randomUUID()) {
  return parse(await withdrawalRoute.POST(new Request(`${origin}/api/v1/me/event-requests/${requestId}/withdrawal`, {
    method: "POST", headers: await mutationHeaders(username, key), body: JSON.stringify(body),
  }), params(requestId)));
}

async function resubmit(username: string | null, requestId: string, body: unknown, key: string = randomUUID()) {
  return parse(await resubmissionRoute.POST(new Request(`${origin}/api/v1/me/event-requests/${requestId}/resubmission`, {
    method: "POST", headers: await mutationHeaders(username, key), body: JSON.stringify(body),
  }), params(requestId)));
}

async function requestDetail(username: string, requestId: string) {
  return parse(await requestRoute.GET(new Request(`${origin}/api/v1/me/event-requests/${requestId}`, {
    headers: { Cookie: await cookieFor(username) },
  }), params(requestId)));
}

async function publicDetail(username: string, eventId: string) {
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

type RequestFixture = {
  kind?: "new" | "edit";
  status: "pending" | "approved" | "rejected" | "withdrawn";
  title?: string;
  startsAt?: string;
  /** 受付日時。既定は1日前。 */
  submittedAt?: string;
};
type Fixture = {
  author?: string;
  /** 公開版の日時。指定すると公開済みの本体にする。 */
  published?: { startsAt?: string; endsAt?: string | null };
  hidden?: boolean;
  cancelled?: boolean;
  requests: RequestFixture[];
};

/** イベント・版・申請を直接作成する。申請は配列の順に受付日時が新しくなるよう指定する。 */
async function addEvent(fixture: Fixture) {
  const { rows: [event] } = await target.client.query<{ id: string }>(`
    INSERT INTO events (author_id, origin_kind, forced_hidden_at, cancelled_at, cancellation_reason)
    VALUES ($1, 'student', CASE WHEN $2 THEN now() END, CASE WHEN $3 THEN now() END, CASE WHEN $3 THEN '雨天' END)
    RETURNING id`, [id(fixture.author ?? "poc_s001"), fixture.hidden ?? false, fixture.cancelled ?? false]);
  let revisionNo = 0;
  async function addRevision(title: string, startsAt: string, endsAt: string | null = null) {
    const { rows: [row] } = await target.client.query<{ id: string }>(`
      INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, ends_at, format, venue)
      VALUES ($1, $2, $3, '本文', $4, $5, 'in_person', '旧会場') RETURNING id`,
    [event.id, ++revisionNo, title, startsAt, endsAt]);
    return row.id;
  }
  if (fixture.published) {
    const revisionId = await addRevision("公開題名", fixture.published.startsAt ?? jstDayStart(3), fixture.published.endsAt ?? null);
    await target.client.query("UPDATE events SET public_revision_id = $2, first_published_at = now() WHERE id = $1", [event.id, revisionId]);
  }
  const requestIds: string[] = [];
  for (const [index, item] of fixture.requests.entries()) {
    const revisionId = await addRevision(item.title ?? `申請題名${index + 1} ${secret}`, item.startsAt ?? jstDayStart(3));
    const decided = item.status === "approved" || item.status === "rejected";
    const { rows: [row] } = await target.client.query<{ id: string }>(`
      INSERT INTO event_requests (event_id, revision_id, request_kind, status, submitted_at, decided_at, reviewer_id, decision_reason)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN $5::timestamptz + interval '1 minute' END, CASE WHEN $6 THEN $7 END,
        CASE WHEN $4 = 'rejected' THEN '日程を見直してください' END)
      RETURNING id`,
    [event.id, revisionId, item.kind ?? (fixture.published ? "edit" : "new"), item.status,
      item.submittedAt ?? new Date(Date.now() - day + index * 60_000).toISOString(), decided, id("poc_school")]);
    requestIds.push(row.id);
  }
  return { eventId: event.id, requestIds };
}

async function requestRow(requestId: string) {
  const { rows: [row] } = await target.client.query<{
    status: string; version: number; revision_id: string; submitted_at: Date; request_kind: string; title: string;
  }>(`SELECT r.status, r.version, r.revision_id, r.submitted_at, r.request_kind, v.title
    FROM event_requests r JOIN event_revisions v ON v.id = r.revision_id WHERE r.id = $1`, [requestId]);
  return row;
}

async function counts() {
  const { rows: [row] } = await target.client.query<{ revisions: number; requests: number; notifications: number }>(`
    SELECT (SELECT count(*) FROM event_revisions)::int AS revisions, (SELECT count(*) FROM event_requests)::int AS requests,
      (SELECT count(*) FROM notifications)::int AS notifications`);
  return row;
}

async function eventVersion(eventId: string) {
  const { rows: [row] } = await target.client.query<{ version: number }>("SELECT version FROM events WHERE id = $1", [eventId]);
  return row.version;
}

function expectRejected(result: Awaited<ReturnType<typeof parse>>, status: number, code: string) {
  expect([result.status, result.body.error?.code]).toEqual([status, code]);
  expect(result.text).not.toContain(secret);
}

describe("申請中修正（API-EV-09）", () => {
  it("AC-04 初回受付日時を維持して版を差し替え、旧版での操作は競合になる。通知は追加しない", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending" }] });
    const before = await requestRow(requestId);
    const key = randomUUID();
    const { status, body } = await modify("poc_s001", requestId, { expectedVersion: 1, content: content() }, key);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ resource: { type: "event_request", id: requestId }, version: 2, state: "pending" });

    const after = await requestRow(requestId);
    expect(after).toMatchObject({ status: "pending", version: 2, title: "修正後の説明会", request_kind: "new" });
    expect(after.submitted_at.toISOString()).toBe(before.submitted_at.toISOString());
    expect(after.revision_id).not.toBe(before.revision_id);
    // 旧版は不変のまま残し、申請は増やさない。
    expect(await counts()).toEqual({ revisions: 2, requests: 1, notifications: 0 });
    expect(await eventVersion(eventId)).toBe(2);

    // 同じ再送キー・本文の再送は同じ結果を返し、版を重ねない。
    const replay = await modify("poc_s001", requestId, { expectedVersion: 1, content: content() }, key);
    expect(replay.body.data).toEqual(body.data);
    expect(replay.body.meta.replayed).toBe(true);
    expect(await counts()).toEqual({ revisions: 2, requests: 1, notifications: 0 });

    // 旧版（version=1）を前提にした修正・取り下げは競合になる。
    expectRejected(await modify("poc_s001", requestId, { expectedVersion: 1, content: content({ title: "古い版から" }) }), 409, "VERSION_CONFLICT");
    expectRejected(await withdraw("poc_s001", requestId, { expectedVersion: 1 }), 409, "VERSION_CONFLICT");

    const shown = await requestDetail("poc_s001", requestId);
    expect(shown.body.data).toMatchObject({
      version: 2, status: "pending", submittedAt: before.submitted_at.toISOString(),
      content: { title: "修正後の説明会" },
      capabilities: { canEdit: true, canWithdraw: true, canResubmit: false },
    });
  });

  it("開始日が過ぎた新規申請は当日以降へ修正すると要開催日修正が外れる", async () => {
    const { requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending", startsAt: jstDayStart(-1) }] });
    expect((await requestDetail("poc_s001", requestId)).body.data).toMatchObject({
      needsDateCorrection: true, capabilities: { canEdit: true },
    });
    const past = await modify("poc_s001", requestId, { expectedVersion: 1, content: content({ startsAt: jstDayStart(-1) }) });
    expect([past.status, past.body.error?.fields?.map((field) => field.path)]).toEqual([422, ["content.startsAt"]]);
    expect(await counts()).toMatchObject({ revisions: 1 });

    const fixed = await modify("poc_s001", requestId, { expectedVersion: 1, content: content({ startsAt: jstDayStart(0) }) });
    expect(fixed.status).toBe(200);
    expect((await requestDetail("poc_s001", requestId)).body.data).toMatchObject({ needsDateCorrection: false });
  });

  it("編集申請の修正では旧公開版を維持し、開催終了・中止した本体の申請は修正できない", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ published: {}, requests: [{ status: "pending" }] });
    // 公開済みの本文編集では、開始日が過去でも公開版の終了前なら修正できる。
    const edited = await modify("poc_s001", requestId, { expectedVersion: 1, content: content({ startsAt: jstDayStart(-1), endsAt: jstDayStart(5) }) });
    expect(edited.status).toBe(200);
    expect((await publicDetail("poc_s002", eventId)).body.data).toMatchObject({ content: { title: "公開題名" } });

    const ended = await addEvent({ published: { startsAt: jstDayStart(-2), endsAt: jstDayStart(-1) }, requests: [{ status: "pending" }] });
    const cancelled = await addEvent({ published: {}, cancelled: true, requests: [{ status: "pending" }] });
    // 終了した本体の編集申請は、修正の前の期限同期で自動取り下げされて版が進むため、旧版での修正は競合になる。
    expectRejected(await modify("poc_s001", ended.requestIds[0], { expectedVersion: 1, content: content() }), 409, "VERSION_CONFLICT");
    expect((await requestDetail("poc_s001", ended.requestIds[0])).body.data).toMatchObject({
      status: "withdrawn", capabilities: { canEdit: false, canWithdraw: false },
    });
    expectRejected(await modify("poc_s001", cancelled.requestIds[0], { expectedVersion: 1, content: content() }), 409, "STATE_CONFLICT");
    expect((await requestDetail("poc_s001", cancelled.requestIds[0])).body.data?.capabilities)
      .toMatchObject({ canEdit: false, canWithdraw: false });
    // 修正できたのは1件目だけ（公開版・申請版・修正版の3版）。終了・中止の本体は2版ずつのまま。
    expect(await counts()).toMatchObject({ revisions: 7, requests: 3 });
  });

  it("フォームで変更していない日時は、ミリ秒未満の精度も元の版のまま引き継ぐ", async () => {
    const startsAt = "2099-05-01T01:00:00.000250Z";
    const endsAt = "2099-05-01T03:00:00.000500Z";
    const pending = await addEvent({ requests: [{ status: "pending" }] });
    const rejected = await addEvent({ requests: [{ status: "rejected" }] });
    await target.client.query(`UPDATE event_revisions SET starts_at = $1, ends_at = $2
      WHERE id IN (SELECT revision_id FROM event_requests WHERE id = ANY($3::uuid[]))`,
    [startsAt, endsAt, [pending.requestIds[0], rejected.requestIds[0]]]);

    // 画面と同じく、申請詳細（API-EV-08）の日時をそのまま送り、題名だけを変える。
    const shown = (await requestDetail("poc_s001", pending.requestIds[0])).body.data!.content!;
    expect([shown.startsAt, shown.endsAt]).toEqual(["2099-05-01T01:00:00.000Z", endsAt]);
    const unchanged = { startsAt: shown.startsAt, endsAt: shown.endsAt };
    expect((await modify("poc_s001", pending.requestIds[0], { expectedVersion: 1, content: content({ title: "題名だけ修正", ...unchanged }) })).status).toBe(200);
    const resubmitted = await resubmit("poc_s001", rejected.requestIds[0], { expectedVersion: 1, content: content({ title: "題名だけ修正", ...unchanged }) });
    expect(resubmitted.status).toBe(201);

    const { rows } = await target.client.query<{ starts: string; ends: string }>(`
      SELECT to_char(starts_at AT TIME ZONE 'UTC', 'HH24:MI:SS.US') AS starts, to_char(ends_at AT TIME ZONE 'UTC', 'HH24:MI:SS.US') AS ends
      FROM event_revisions v JOIN event_requests r ON r.revision_id = v.id WHERE r.id = ANY($1::uuid[])`,
    [[pending.requestIds[0], resubmitted.body.data!.resource!.id]]);
    expect(rows).toEqual([
      { starts: "01:00:00.000250", ends: "03:00:00.000500" },
      { starts: "01:00:00.000250", ends: "03:00:00.000500" },
    ]);

    // 変更した日時は入力どおりに保存する。
    const changed = await addEvent({ requests: [{ status: "pending" }] });
    await target.client.query(`UPDATE event_revisions SET ends_at = $1
      WHERE id = (SELECT revision_id FROM event_requests WHERE id = $2)`, [endsAt, changed.requestIds[0]]);
    const newEnd = "2099-05-01T04:00:00.000Z";
    expect((await modify("poc_s001", changed.requestIds[0], {
      expectedVersion: 1, content: content({ startsAt: "2099-05-01T01:00:00.000Z", endsAt: newEnd }),
    })).status).toBe(200);
    expect((await requestDetail("poc_s001", changed.requestIds[0])).body.data?.content).toMatchObject({ endsAt: newEnd });
  });

  it("審査中でない申請（承認・却下・取り下げ済み）は修正できない", async () => {
    const { requestIds } = await addEvent({
      published: {}, requests: [{ status: "approved" }, { status: "rejected" }, { status: "withdrawn" }],
    });
    for (const requestId of requestIds) {
      expectRejected(await modify("poc_s001", requestId, { expectedVersion: 1, content: content() }), 409, "STATE_CONFLICT");
    }
  });
});

describe("取り下げ（API-EV-10）", () => {
  it("AC-04 取り下げた申請は閲覧専用で、修正・再申請・再度の取り下げで再開できない。通知は追加しない", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending" }] });
    const { status, body } = await withdraw("poc_s001", requestId, { expectedVersion: 1 });
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ resource: { type: "event_request", id: requestId }, version: 2, state: "withdrawn" });
    expect(await requestRow(requestId)).toMatchObject({ status: "withdrawn", version: 2 });
    expect(await eventVersion(eventId)).toBe(2);
    expect(await counts()).toEqual({ revisions: 1, requests: 1, notifications: 0 });

    expect((await requestDetail("poc_s001", requestId)).body.data?.capabilities)
      .toMatchObject({ canEdit: false, canWithdraw: false, canResubmit: false });
    expectRejected(await modify("poc_s001", requestId, { expectedVersion: 2, content: content() }), 409, "STATE_CONFLICT");
    expectRejected(await withdraw("poc_s001", requestId, { expectedVersion: 2 }), 409, "STATE_CONFLICT");
    expectRejected(await resubmit("poc_s001", requestId, { expectedVersion: 2, content: content() }), 409, "STATE_CONFLICT");
    expect(await counts()).toEqual({ revisions: 1, requests: 1, notifications: 0 });
  });

  it("公開済みイベントの編集申請を取り下げても公開版と強制非表示を変えない", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ published: {}, hidden: true, requests: [{ status: "pending" }] });
    expect((await withdraw("poc_s001", requestId, { expectedVersion: 1 })).status).toBe(200);
    const { rows: [row] } = await target.client.query<{ hidden: boolean; title: string }>(`
      SELECT e.forced_hidden_at IS NOT NULL AS hidden, v.title FROM events e
      JOIN event_revisions v ON v.id = e.public_revision_id WHERE e.id = $1`, [eventId]);
    expect(row).toEqual({ hidden: true, title: "公開題名" });
  });
});

describe("却下後の再申請（API-EV-11）", () => {
  it("AC-04 新しい受付日時で申請を作り、旧却下履歴を保持して審査依頼を通知する", async () => {
    const { eventId, requestIds: [rejectedId] } = await addEvent({ requests: [{ status: "rejected" }] });
    const before = await requestRow(rejectedId);
    expect((await requestDetail("poc_s001", rejectedId)).body.data?.capabilities).toMatchObject({ canResubmit: true });

    const { status, body } = await resubmit("poc_s001", rejectedId, { expectedVersion: 1, content: content() });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({ resource: { type: "event_request" }, version: 1, state: "pending" });
    const newId = body.data!.resource!.id;
    expect(newId).not.toBe(rejectedId);

    const created = await requestRow(newId);
    expect(created).toMatchObject({ status: "pending", version: 1, request_kind: "new", title: "修正後の説明会" });
    expect(created.submitted_at.getTime()).toBeGreaterThan(before.submitted_at.getTime());
    expect(await requestRow(rejectedId)).toMatchObject({ status: "rejected", version: 1 });
    expect(await eventVersion(eventId)).toBe(2);
    const { rows: notified } = await target.client.query<{ kind: string }>(
      "SELECT kind FROM notifications WHERE event_request_id = $1", [newId]);
    expect(notified.length).toBeGreaterThan(0);
    expect(new Set(notified.map(({ kind }) => kind))).toEqual(new Set(["event_review_requested"]));

    // 同じ却下申請からの再申請は、別の pending があるため競合になる。
    expectRejected(await resubmit("poc_s001", rejectedId, { expectedVersion: 1, content: content() }), 409, "STATE_CONFLICT");
    expect((await requestDetail("poc_s001", rejectedId)).body.data?.capabilities).toMatchObject({ canResubmit: false });
  });

  it("公開後の再申請では現在の公開版を維持し、開始日が過去でも公開版の終了前なら再申請できる", async () => {
    const { eventId, requestIds: [rejectedId] } = await addEvent({ published: {}, requests: [{ status: "rejected" }] });
    const { status, body } = await resubmit("poc_s001", rejectedId, {
      expectedVersion: 1, content: content({ startsAt: jstDayStart(-1), endsAt: jstDayStart(5) }),
    });
    expect(status).toBe(201);
    expect(await requestRow(body.data!.resource!.id)).toMatchObject({ request_kind: "edit", status: "pending" });
    expect((await publicDetail("poc_s002", eventId)).body.data).toMatchObject({ content: { title: "公開題名" } });
  });

  it("新規申請の再申請は開始日が今日以降でなければならない", async () => {
    const { requestIds: [rejectedId] } = await addEvent({ requests: [{ status: "rejected" }] });
    const past = await resubmit("poc_s001", rejectedId, { expectedVersion: 1, content: content({ startsAt: jstDayStart(-1) }) });
    expect([past.status, past.body.error?.fields?.map((field) => field.path)]).toEqual([422, ["content.startsAt"]]);
    expect(await counts()).toMatchObject({ requests: 1, notifications: 0 });
  });

  it("最新でない却下済み申請からも、別の pending がなく本体が開催予定なら再申請できる（API設計書 §9）", async () => {
    const { requestIds: [older, newer] } = await addEvent({ published: {}, requests: [{ status: "rejected" }, { status: "rejected" }] });
    expect((await requestDetail("poc_s001", older)).body.data?.capabilities).toMatchObject({ canResubmit: true });
    const { status, body } = await resubmit("poc_s001", older, { expectedVersion: 1, content: content() });
    expect(status).toBe(201);
    expect(await requestRow(body.data!.resource!.id)).toMatchObject({ request_kind: "edit", status: "pending" });
    // 再申請で pending ができたため、どちらの却下申請からも続けて再申請できない。
    for (const requestId of [older, newer]) {
      expect((await requestDetail("poc_s001", requestId)).body.data?.capabilities).toMatchObject({ canResubmit: false });
    }
    expectRejected(await resubmit("poc_s001", newer, { expectedVersion: 1, content: content() }), 409, "STATE_CONFLICT");
  });

  it("却下後の申請を取り下げても、先の却下済み申請から再申請でき、取り下げた申請は閲覧専用のまま", async () => {
    const { requestIds: [rejected, withdrawn] } = await addEvent({
      published: {}, requests: [{ kind: "edit", status: "rejected" }, { kind: "edit", status: "withdrawn" }],
    });
    expect((await requestDetail("poc_s001", rejected)).body.data?.capabilities).toMatchObject({ canResubmit: true });
    const { status, body } = await resubmit("poc_s001", rejected, { expectedVersion: 1, content: content({ title: "再申請題名" }) });
    expect(status).toBe(201);
    expect(await requestRow(body.data!.resource!.id)).toMatchObject({ request_kind: "edit", status: "pending" });
    expect((await requestDetail("poc_s001", withdrawn)).body.data?.capabilities)
      .toMatchObject({ canEdit: false, canWithdraw: false, canResubmit: false });
    expect(await requestRow(withdrawn)).toMatchObject({ status: "withdrawn", version: 1 });
    expectRejected(await resubmit("poc_s001", withdrawn, { expectedVersion: 1, content: content() }), 409, "STATE_CONFLICT");
  });

  it("開催終了・中止した本体、公開済みになった本体の過去の新規申請、却下以外の申請からは再申請できない", async () => {
    const ended = await addEvent({ published: { startsAt: jstDayStart(-2), endsAt: jstDayStart(-1) }, requests: [{ status: "rejected" }] });
    const cancelled = await addEvent({ published: {}, cancelled: true, requests: [{ status: "rejected" }] });
    // 新規申請が却下された後、再申請が承認されて公開済みになった本体。
    const publishedLater = await addEvent({ published: {}, requests: [{ kind: "new", status: "rejected" }, { kind: "new", status: "approved" }] });
    const approved = await addEvent({ published: {}, requests: [{ status: "approved" }] });
    const before = await counts();
    for (const requestId of [ended.requestIds[0], cancelled.requestIds[0], publishedLater.requestIds[0], approved.requestIds[0]]) {
      expectRejected(await resubmit("poc_s001", requestId, { expectedVersion: 1, content: content() }), 409, "STATE_CONFLICT");
      expect((await requestDetail("poc_s001", requestId)).body.data?.capabilities).toMatchObject({ canResubmit: false });
    }
    expect(await counts()).toEqual(before);
  });
});

describe("申請への操作の認可", () => {
  it("他人・存在しない申請は区別せず404で、内容を返さず何も変えない", async () => {
    const pending = await addEvent({ requests: [{ status: "pending" }] });
    const rejected = await addEvent({ requests: [{ status: "rejected" }] });
    const before = await counts();
    for (const requestId of [pending.requestIds[0], rejected.requestIds[0], randomUUID()]) {
      expectRejected(await modify("poc_s002", requestId, { expectedVersion: 1, content: content() }), 404, "NOT_FOUND");
      expectRejected(await withdraw("poc_s002", requestId, { expectedVersion: 1 }), 404, "NOT_FOUND");
      expectRejected(await resubmit("poc_s002", requestId, { expectedVersion: 1, content: content() }), 404, "NOT_FOUND");
    }
    expect(await counts()).toEqual(before);
    expect(await requestRow(pending.requestIds[0])).toMatchObject({ status: "pending", version: 1 });
  });

  it("他人の申請が別の処理でロックされていても、ロックを待たずに404を返す", async () => {
    const { eventId, requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending" }] });
    const holder = new Pool({ connectionString: target.url.toString(), max: 1 });
    const client = await holder.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM events WHERE id = $1 FOR UPDATE", [eventId]);
      await client.query("SELECT 1 FROM event_requests WHERE id = $1 FOR UPDATE", [requestId]);
      const started = Date.now();
      expectRejected(await modify("poc_s002", requestId, { expectedVersion: 1, content: content() }), 404, "NOT_FOUND");
      expectRejected(await withdraw("poc_s002", requestId, { expectedVersion: 1 }), 404, "NOT_FOUND");
      expectRejected(await resubmit("poc_s002", requestId, { expectedVersion: 1, content: content() }), 404, "NOT_FOUND");
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await holder.end();
    }
  });

  it("プロフィール非表示中は修正・取り下げ・再申請できず、操作可否もすべて false", async () => {
    const pending = await addEvent({ author: "poc_hidden", requests: [{ status: "pending" }] });
    const rejected = await addEvent({ author: "poc_hidden", requests: [{ status: "rejected" }] });
    expectRejected(await modify("poc_hidden", pending.requestIds[0], { expectedVersion: 1, content: content() }), 403, "PROFILE_WRITE_RESTRICTED");
    expectRejected(await withdraw("poc_hidden", pending.requestIds[0], { expectedVersion: 1 }), 403, "PROFILE_WRITE_RESTRICTED");
    expectRejected(await resubmit("poc_hidden", rejected.requestIds[0], { expectedVersion: 1, content: content() }), 403, "PROFILE_WRITE_RESTRICTED");
    for (const requestId of [pending.requestIds[0], rejected.requestIds[0]]) {
      expect((await requestDetail("poc_hidden", requestId)).body.data?.capabilities)
        .toMatchObject({ canEdit: false, canWithdraw: false, canResubmit: false });
    }
  });

  it("未認証は401で、入力の形が不正なら422になる", async () => {
    const { requestIds: [requestId] } = await addEvent({ requests: [{ status: "pending" }] });
    expect((await modify(null, requestId, { expectedVersion: 1, content: content() })).status).toBe(401);
    expect((await withdraw(null, requestId, { expectedVersion: 1 })).status).toBe(401);
    expect((await withdraw("poc_s001", requestId, { expectedVersion: 1, reason: "不要" })).status).toBe(422);
    expect((await modify("poc_s001", requestId, { expectedVersion: 1, content: { title: "題名だけ" } })).status).toBe(422);
    expect(await requestRow(requestId)).toMatchObject({ status: "pending", version: 1 });
  });
});
