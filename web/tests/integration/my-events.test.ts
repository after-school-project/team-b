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
/** 他人のイベントだけに入れる文字列。本人向けの応答に含まれないことを確認する。 */
const otherSecret = "OthersOnlyEventTitle";

let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;
let ids: Map<string, string>;
let listRoute: typeof import("../../src/app/api/v1/me/events/route");
let detailRoute: typeof import("../../src/app/api/v1/me/events/[eventId]/route");
let historyRoute: typeof import("../../src/app/api/v1/me/events/[eventId]/requests/route");
let requestRoute: typeof import("../../src/app/api/v1/me/event-requests/[requestId]/route");
let ipCounter = 0;
const cookies = new Map<string, string>();

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString(), max: 5 });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-my-events-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  credentials = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8")) as Record<string, string>;
  const { rows } = await target.client.query<{ id: string; username: string }>(
    'SELECT id, username FROM "user" WHERE username IS NOT NULL',
  );
  ids = new Map(rows.map(({ id, username }) => [username, id]));
  listRoute = await import("../../src/app/api/v1/me/events/route");
  detailRoute = await import("../../src/app/api/v1/me/events/[eventId]/route");
  historyRoute = await import("../../src/app/api/v1/me/events/[eventId]/requests/route");
  requestRoute = await import("../../src/app/api/v1/me/event-requests/[requestId]/route");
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

type Item = Record<string, unknown> & { id: string; title?: string; capabilities?: Record<string, boolean> };
type Body = {
  data?: Item & { items?: Item[] };
  meta?: { page?: { totalCount: number; nextCursor: string | null; hasMore: boolean } };
  error?: { code: string };
};

async function parse(response: Response) {
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) as Body };
}

async function headers(username: string | null) {
  return username ? { Cookie: await cookieFor(username) } : undefined;
}

async function list(username: string | null, search = "") {
  return parse(await listRoute.GET(new Request(`${origin}/api/v1/me/events${search}`, { headers: await headers(username) }), {}));
}

async function detail(username: string, eventId: string) {
  return parse(await detailRoute.GET(new Request(`${origin}/api/v1/me/events/${eventId}`, { headers: await headers(username) }),
    { params: Promise.resolve({ eventId }) }));
}

async function history(username: string, eventId: string, search = "") {
  return parse(await historyRoute.GET(new Request(`${origin}/api/v1/me/events/${eventId}/requests${search}`, { headers: await headers(username) }),
    { params: Promise.resolve({ eventId }) }));
}

async function request(username: string, requestId: string) {
  return parse(await requestRoute.GET(new Request(`${origin}/api/v1/me/event-requests/${requestId}`, { headers: await headers(username) }),
    { params: Promise.resolve({ requestId }) }));
}

/** 今日（JST）の開始時刻から日数をずらした UTC の ISO 文字列。 */
function jstDayStart(offsetDays: number) {
  const jstDay = Math.floor((Date.now() + jstOffset) / day);
  return new Date((jstDay + offsetDays) * day - jstOffset).toISOString();
}

type RevisionInput = { title: string; startsAt?: string; endsAt?: string | null };
type RequestInput = {
  kind: "new" | "edit";
  status: "pending" | "approved" | "rejected" | "withdrawn";
  revision: RevisionInput;
  submittedAt: string;
  decisionReason?: string;
  withdrawalReason?: string;
};
type EventInput = {
  author: string;
  origin?: "staff" | "student" | "alumni";
  createdAt?: string;
  publicRevision?: RevisionInput;
  hidden?: boolean;
  cancelled?: boolean;
  requests?: RequestInput[];
};

/** イベント・版・申請を直接作成する。版番号は公開版、申請の順。 */
async function addEvent(input: EventInput) {
  const { rows: [event] } = await target.client.query<{ id: string }>(`
    INSERT INTO events (author_id, origin_kind, forced_hidden_at, cancelled_at, cancellation_reason, created_at, updated_at)
    VALUES ($1, $2, CASE WHEN $3 THEN now() END, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN '雨天' END,
      coalesce($5::timestamptz, now()), coalesce($5::timestamptz, now()))
    RETURNING id`,
  [id(input.author), input.origin ?? "student", input.hidden ?? false, input.cancelled ?? false, input.createdAt ?? null]);
  let revisionNo = 0;
  async function addRevision(revision: RevisionInput) {
    const { rows: [row] } = await target.client.query<{ id: string }>(`
      INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, ends_at, format, venue)
      VALUES ($1, $2, $3, $4, $5, $6, 'in_person', '体育館') RETURNING id`,
    [event.id, ++revisionNo, revision.title, `${revision.title}の本文`, revision.startsAt ?? jstDayStart(3), revision.endsAt ?? null]);
    return row.id;
  }
  if (input.publicRevision) {
    const revisionId = await addRevision(input.publicRevision);
    await target.client.query("UPDATE events SET public_revision_id = $2, first_published_at = now() WHERE id = $1", [event.id, revisionId]);
  }
  const requestIds: string[] = [];
  for (const item of input.requests ?? []) {
    const revisionId = await addRevision(item.revision);
    const decided = item.status === "approved" || item.status === "rejected";
    const { rows: [row] } = await target.client.query<{ id: string }>(`
      INSERT INTO event_requests (event_id, revision_id, request_kind, status, submitted_at, decided_at, reviewer_id,
        decision_reason, withdrawal_reason)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN $5::timestamptz + interval '1 hour' END, CASE WHEN $6 THEN $7 END, $8, $9)
      RETURNING id`,
    [event.id, revisionId, item.kind, item.status, item.submittedAt, decided, id("poc_school"),
      item.decisionReason ?? null, item.withdrawalReason ?? null]);
    requestIds.push(row.id);
  }
  return { eventId: event.id, requestIds };
}

function minutesAgo(minutes: number) {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** poc_s001 の状態の異なるイベントと、他人（poc_s002）のイベント。登録日時は a が最も新しい。 */
async function seedOwnEvents() {
  const a = await addEvent({ author: "poc_s001", createdAt: minutesAgo(1),
    requests: [{ kind: "new", status: "pending", revision: { title: "未公開の新規申請", startsAt: jstDayStart(5) }, submittedAt: minutesAgo(1) }] });
  const b = await addEvent({ author: "poc_s001", createdAt: minutesAgo(2), publicRevision: { title: "公開中で編集審査中", startsAt: jstDayStart(4) },
    requests: [{ kind: "edit", status: "pending", revision: { title: "編集申請の題名", startsAt: jstDayStart(30) }, submittedAt: minutesAgo(2) }] });
  const c = await addEvent({ author: "poc_s001", createdAt: minutesAgo(3),
    publicRevision: { title: "開催終了", startsAt: jstDayStart(-3), endsAt: jstDayStart(-2) } });
  const d = await addEvent({ author: "poc_s001", createdAt: minutesAgo(4), cancelled: true, publicRevision: { title: "開催中止", startsAt: jstDayStart(6) } });
  const e = await addEvent({ author: "poc_s001", createdAt: minutesAgo(5), hidden: true, publicRevision: { title: "非表示中", startsAt: jstDayStart(2) } });
  const f = await addEvent({ author: "poc_s001", createdAt: minutesAgo(6),
    requests: [{ kind: "new", status: "rejected", revision: { title: "却下された新規申請", startsAt: jstDayStart(8) }, submittedAt: minutesAgo(6), decisionReason: "日程が重複しています" }] });
  const g = await addEvent({ author: "poc_s001", createdAt: minutesAgo(7),
    requests: [{ kind: "new", status: "withdrawn", revision: { title: "取り下げた新規申請", startsAt: jstDayStart(9) }, submittedAt: minutesAgo(7), withdrawalReason: "延期のため" }] });
  // 過去に却下された編集があっても、最新が承認なら却下の条件に当たらない。
  const h = await addEvent({ author: "poc_s001", createdAt: minutesAgo(8), publicRevision: { title: "却下後に承認", startsAt: jstDayStart(1) },
    requests: [
      { kind: "edit", status: "rejected", revision: { title: "却下された編集" }, submittedAt: minutesAgo(30), decisionReason: "記載不足" },
      { kind: "edit", status: "approved", revision: { title: "承認された編集" }, submittedAt: minutesAgo(20) },
    ] });
  const other = await addEvent({ author: "poc_s002", createdAt: minutesAgo(1), publicRevision: { title: otherSecret },
    requests: [{ kind: "edit", status: "rejected", revision: { title: otherSecret }, submittedAt: minutesAgo(1), decisionReason: otherSecret }] });
  return { a, b, c, d, e, f, g, h, other };
}

function titles(body: Body) {
  return (body.data?.items ?? []).map((item) => item.title);
}

describe("API-EV-05 本人のイベント一覧", () => {
  it("AC-03 本人のイベントだけを、公開・申請の状態が重なっても1件として返す", async () => {
    await seedOwnEvents();
    const { status, text, body } = await list("poc_s001");
    expect(status).toBe(200);
    expect(titles(body)).toEqual([
      "未公開の新規申請", "公開中で編集審査中", "開催終了", "開催中止", "非表示中", "却下された新規申請", "取り下げた新規申請", "却下後に承認",
    ]);
    expect(body.meta?.page).toMatchObject({ totalCount: 8, hasMore: false });
    expect(text).not.toContain(otherSecret);
    expect(text).not.toContain("編集申請の題名");

    const byTitle = new Map((body.data?.items ?? []).map((item) => [item.title, item]));
    expect(byTitle.get("未公開の新規申請")).toMatchObject({
      publicationState: "unpublished", holdingState: null, latestRequestStatus: "pending", originKind: "student",
      pendingRequest: { kind: "new", status: "pending", needsDateCorrection: false },
      startsAt: jstDayStart(5), effectiveEndsAt: jstDayStart(6),
    });
    expect(byTitle.get("公開中で編集審査中")).toMatchObject({
      publicationState: "public", holdingState: "scheduled", startsAt: jstDayStart(4), pendingRequest: { kind: "edit" },
    });
    expect(byTitle.get("開催終了")).toMatchObject({ publicationState: "public", holdingState: "ended", pendingRequest: null, latestRequestStatus: null });
    expect(byTitle.get("開催中止")).toMatchObject({ holdingState: "cancelled" });
    expect(byTitle.get("非表示中")).toMatchObject({ publicationState: "hidden", holdingState: "scheduled" });
    expect(byTitle.get("却下後に承認")).toMatchObject({ latestRequestStatus: "approved", pendingRequest: null });

    // 公開後編集は公開済み・開催予定・審査中なし、取り下げは審査中の申請あり、
    // 再申請は審査中なし・本体が未終了・未中止で、本体に合う種類の却下済み申請があるとき（最新の申請に限らない）。
    // 中止（API-EV-12）は公開済み・開催予定の本体（強制非表示中・編集審査中を含む）。
    const allowed = (name: string) => (body.data?.items ?? [])
      .filter((item) => item.capabilities?.[name]).map((item) => item.title).sort();
    expect(allowed("canEdit")).toEqual(["却下後に承認", "非表示中"].sort());
    expect(allowed("canWithdraw")).toEqual(["公開中で編集審査中", "未公開の新規申請"].sort());
    expect(allowed("canResubmit")).toEqual(["却下された新規申請", "却下後に承認"].sort());
    expect(allowed("canCancel")).toEqual(["公開中で編集審査中", "却下後に承認", "非表示中"].sort());
    for (const item of body.data?.items ?? []) {
      expect(Object.entries(item.capabilities ?? {})
        .filter(([name, value]) => !["canEdit", "canWithdraw", "canResubmit", "canCancel"].includes(name) && value)).toEqual([]);
    }
  });

  it("申請フィルターは最新の申請状態、開催フィルターは公開本体の開催状態で判定し、件数も同じ条件にする", async () => {
    await seedOwnEvents();
    const cases: [string, string[]][] = [
      ["pending", ["未公開の新規申請", "公開中で編集審査中"]],
      ["rejected", ["却下された新規申請"]],
      ["withdrawn", ["取り下げた新規申請"]],
      ["scheduled", ["公開中で編集審査中", "非表示中", "却下後に承認"]],
      ["ended", ["開催終了"]],
      ["cancelled", ["開催中止"]],
    ];
    for (const [state, expected] of cases) {
      const { status, text, body } = await list("poc_s001", `?state=${state}`);
      expect(status, state).toBe(200);
      expect(titles(body), state).toEqual(expected);
      expect(body.meta?.page?.totalCount, state).toBe(expected.length);
      expect(text).not.toContain(otherSecret);
    }
  });

  it("開催日時が近い順は表示元の版の開始日時で並べ、ページの続きで重複・欠落しない", async () => {
    await seedOwnEvents();
    const seen: unknown[] = [];
    let cursor: string | null = null;
    do {
      const search: string = `?sort=starts_asc&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const { status, body } = await list("poc_s001", search);
      expect(status).toBe(200);
      expect(body.meta?.page?.totalCount).toBe(8);
      seen.push(...titles(body));
      cursor = body.meta?.page?.nextCursor ?? null;
    } while (cursor);
    // 公開済みは公開版、未公開は最新の申請版の開始日時。編集申請の日時（30日後）は使わない。
    expect(seen).toEqual([
      "開催終了", "却下後に承認", "非表示中", "公開中で編集審査中", "未公開の新規申請", "開催中止", "却下された新規申請", "取り下げた新規申請",
    ]);
  });

  it("未定義の条件・別の一覧のカーソルは拒否し、停止中・未ログインは本人のデータを返さない", async () => {
    await seedOwnEvents();
    for (const search of ["?state=public", "?sort=updated_desc", "?q=未公開"]) {
      expect((await list("poc_s001", search)).status, search).toBe(400);
    }
    const { body } = await list("poc_s001", "?limit=1");
    const otherFilter = await list("poc_s001", `?state=pending&cursor=${encodeURIComponent(body.meta!.page!.nextCursor!)}`);
    expect(otherFilter.body.error?.code).toBe("INVALID_CURSOR");
    const otherUser = await list("poc_s002", `?cursor=${encodeURIComponent(body.meta!.page!.nextCursor!)}`);
    expect(otherUser.body.error?.code).toBe("INVALID_CURSOR");

    const suspended = await list("poc_suspended");
    expect(suspended.status).toBe(403);
    expect(suspended.body.error?.code).toBe("ACCOUNT_SUSPENDED");
    expect((await list(null)).status).toBe(401);
  });

  it("要開催日修正は、開始日が過去になった審査待ちの新規申請にだけ付く", async () => {
    const { eventId, requestIds: [pendingId] } = await addEvent({ author: "poc_s001",
      requests: [{ kind: "new", status: "pending", revision: { title: "開始日が過去", startsAt: jstDayStart(-1) }, submittedAt: minutesAgo(60 * 24 * 3) }] });
    const today = await addEvent({ author: "poc_s001",
      requests: [{ kind: "new", status: "pending", revision: { title: "開始日が今日", startsAt: jstDayStart(0) }, submittedAt: minutesAgo(5) }] });
    const rejected = await addEvent({ author: "poc_s001",
      requests: [{ kind: "new", status: "rejected", revision: { title: "却下済みで過去", startsAt: jstDayStart(-1) }, submittedAt: minutesAgo(60), decisionReason: "日付" }] });

    const items = new Map(((await list("poc_s001")).body.data?.items ?? []).map((item) => [item.id, item]));
    expect(items.get(eventId)?.pendingRequest).toMatchObject({ needsDateCorrection: true });
    expect(items.get(today.eventId)?.pendingRequest).toMatchObject({ needsDateCorrection: false });
    expect(items.get(rejected.eventId)?.pendingRequest).toBeNull();

    expect((await history("poc_s001", eventId)).body.data?.items?.[0]).toMatchObject({ id: pendingId, needsDateCorrection: true });
    expect((await request("poc_s001", pendingId)).body.data).toMatchObject({ needsDateCorrection: true });
    expect((await detail("poc_s001", eventId)).body.data?.pendingRequest).toMatchObject({ needsDateCorrection: true });
    const rejectedRequest = await request("poc_s001", rejected.requestIds[0]);
    expect(rejectedRequest.body.data).toMatchObject({ status: "rejected", needsDateCorrection: false });
  });
});

describe("API-EV-06 本人のイベント詳細", () => {
  it("強制非表示中も本人には返し、審査中の編集は公開内容に混ぜない", async () => {
    const { b, e, a } = await seedOwnEvents();
    const hidden = await detail("poc_s001", e.eventId);
    expect(hidden.status).toBe(200);
    expect(hidden.body.data).toMatchObject({
      id: e.eventId, version: 1, originKind: "student", publicationState: "hidden", holdingState: "scheduled",
      publicContent: { title: "非表示中", startsAt: jstDayStart(2), endsAt: null, venue: "体育館" },
      pendingRequest: null, deletedContent: null, deletedAt: null, retentionExpiresAt: null,
      author: { userId: id("poc_s001") },
      cancellationReason: null,
      capabilities: { canEdit: true, canCancel: true, canWithdraw: false, canResubmit: false },
    });

    const pendingEdit = await detail("poc_s001", b.eventId);
    expect(pendingEdit.body.data).toMatchObject({
      publicationState: "public", publicContent: { title: "公開中で編集審査中" },
      pendingRequest: { id: b.requestIds[0], kind: "edit", status: "pending" },
      capabilities: { canEdit: false, canWithdraw: true, canResubmit: false },
    });
    expect(pendingEdit.text).not.toContain("編集申請の題名");

    // 未公開の本体は、本人のお知らせ（API-NO-07）と同じく最新の申請版を表示元にする。
    const unpublished = await detail("poc_s001", a.eventId);
    expect(unpublished.body.data).toMatchObject({
      publicationState: "unpublished", holdingState: null, publicContent: { title: "未公開の新規申請" }, capabilities: { canEdit: false },
    });
  });

  it("AC-03 他人・存在しないイベントは区別せず404にし、内容を返さない", async () => {
    const { other } = await seedOwnEvents();
    for (const [username, eventId] of [["poc_s001", other.eventId], ["poc_school", other.eventId], ["poc_s001", randomUUID()]]) {
      const { status, text, body } = await detail(username, eventId);
      expect(status).toBe(404);
      expect(body.error?.code).toBe("NOT_FOUND");
      expect(text).not.toContain(otherSecret);
    }
    expect((await detail("poc_s001", "not-a-uuid")).status).toBe(400);
  });

  it("プロフィール非表示中も本人は閲覧でき、編集はできない", async () => {
    const { eventId } = await addEvent({ author: "poc_hidden", origin: "alumni", publicRevision: { title: "非表示の主催者" } });
    const { status, body } = await detail("poc_hidden", eventId);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ publicationState: "public", capabilities: { canEdit: false } });
    expect(titles((await list("poc_hidden")).body)).toEqual(["非表示の主催者"]);
  });
});

describe("API-EV-07・08 本人の申請履歴と申請詳細", () => {
  it("申請履歴は取り下げ済みも含めて受付日時の新しい順に返し、本文を含めない", async () => {
    const { eventId, requestIds } = await addEvent({ author: "poc_s001", publicRevision: { title: "公開版" },
      requests: [
        { kind: "edit", status: "withdrawn", revision: { title: "最初の編集" }, submittedAt: minutesAgo(30), withdrawalReason: "誤り" },
        { kind: "edit", status: "rejected", revision: { title: "二回目の編集" }, submittedAt: minutesAgo(20), decisionReason: "記載不足" },
        { kind: "edit", status: "pending", revision: { title: "三回目の編集" }, submittedAt: minutesAgo(10) },
      ] });
    const first = await history("poc_s001", eventId, "?limit=2");
    expect(first.status).toBe(200);
    expect(first.body.data?.items?.map((item) => [item.id, item.status])).toEqual([
      [requestIds[2], "pending"], [requestIds[1], "rejected"],
    ]);
    expect(first.body.meta?.page).toMatchObject({ totalCount: 3, hasMore: true });
    expect(first.text).not.toMatch(/回目の編集|記載不足|誤り/);
    expect(Object.keys(first.body.data!.items![0]).sort()).toEqual(
      ["decidedAt", "id", "kind", "needsDateCorrection", "resourceId", "status", "submittedAt", "version"],
    );
    const rest = await history("poc_s001", eventId, `?limit=2&cursor=${encodeURIComponent(first.body.meta!.page!.nextCursor!)}`);
    expect(rest.body.data?.items?.map((item) => item.id)).toEqual([requestIds[0]]);
  });

  it("申請詳細は申請版の本文と審査・取り下げの理由を返し、状態に応じた操作だけを許可する", async () => {
    const { f, g, b } = await seedOwnEvents();
    const rejected = await request("poc_s001", f.requestIds[0]);
    expect(rejected.status).toBe(200);
    expect(rejected.body.data).toMatchObject({
      id: f.requestIds[0], resourceId: f.eventId, kind: "new", status: "rejected", decisionReason: "日程が重複しています",
      withdrawalReason: null, content: { title: "却下された新規申請" }, applicant: { userId: id("poc_s001") },
    });
    expect(rejected.body.data?.decidedAt).toEqual(expect.any(String));

    const withdrawn = await request("poc_s001", g.requestIds[0]);
    expect(withdrawn.body.data).toMatchObject({ status: "withdrawn", withdrawalReason: "延期のため", decidedAt: null });
    const pendingEdit = await request("poc_s001", b.requestIds[0]);
    expect(pendingEdit.body.data).toMatchObject({ kind: "edit", status: "pending", content: { title: "編集申請の題名", startsAt: jstDayStart(30) } });
    const enabled = (result: typeof rejected) =>
      Object.entries(result.body.data?.capabilities ?? {}).filter(([, value]) => value).map(([name]) => name).sort();
    // 却下済みの最新申請は再申請、審査中は修正・取り下げ。取り下げ済みは閲覧専用。
    expect(enabled(rejected)).toEqual(["canResubmit"]);
    expect(enabled(withdrawn)).toEqual([]);
    expect(enabled(pendingEdit)).toEqual(["canEdit", "canWithdraw"]);
  });

  it("AC-03 他人のイベントの履歴・申請、存在しない申請は区別せず404にし、内容を返さない", async () => {
    const { other } = await seedOwnEvents();
    const results = [
      await history("poc_s001", other.eventId),
      await history("poc_s001", randomUUID()),
      await request("poc_s001", other.requestIds[0]),
      await request("poc_school", other.requestIds[0]),
      await request("poc_s001", randomUUID()),
    ];
    for (const { status, text, body } of results) {
      expect(status).toBe(404);
      expect(body.error?.code).toBe("NOT_FOUND");
      expect(text).not.toContain(otherSecret);
    }
  });
});
