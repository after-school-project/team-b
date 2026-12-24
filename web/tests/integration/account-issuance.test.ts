import crypto, { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { seedDevelopmentData } from "../../scripts/development-seed";
import { migrateDatabase } from "../../scripts/lib/database-management";
import { POST as authPost } from "../../src/app/api/auth/[...auth]/route";
import { GET as auditGet } from "../../src/app/api/v1/admin/audit-logs/route";
import { POST as batchResetPost } from "../../src/app/api/v1/admin/accounts/password-resets/route";
import { POST as issuePost } from "../../src/app/api/v1/admin/accounts/route";
import { POST as resetPost } from "../../src/app/api/v1/admin/users/[userId]/password-reset/route";
import { POST as graduationPost } from "../../src/app/api/v1/admin/graduation/changes/route";
import { GET as meGet } from "../../src/app/api/v1/me/route";
import { POST as checkPost } from "../../src/app/api/v1/password-setup/check/route";
import { POST as setupPost } from "../../src/app/api/v1/password-setup/route";
import { POST as reportPost } from "../../src/app/api/v1/reports/route";
import { issueAccounts } from "../../src/admin/account-issuance";
import { keyedDigest } from "../../src/auth/keyed-digest";
import { authOptions } from "../../src/auth/options";
import { setupRateLimit } from "../../src/auth/password-setup";
import * as authSchema from "../../src/db/auth-schema";
import { expectExit, runAccountTask, startAccountTask } from "./account-task";
import { endPool, isolatedDatabase } from "./isolated-database";

/** 学校管理者による発行・再発行と、設定用リンクによるパスワードの設定（#170、API-US-07〜09・API-SET-01・02）。 */

vi.setConfig({ testTimeout: 30_000 });

const origin = "https://school.example";
let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let directory: string;
let credentials: Record<string, string>;
let school: string;

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString() });
  directory = await mkdtemp(join(tmpdir(), "team-b-issuance-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), directory);
  credentials = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  school = await logIn("poc_school");
}, 60_000);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await endPool(pool);
  if (directory) await rm(directory, { recursive: true, force: true });
  await target?.dispose();
});

type Json = Record<string, unknown>;
type Link = { userId: string; username: string; displayName: string | null; baseRole: string; privateRealName: string; setupUrl: string };
type Operation = { operationId: string; resource: { type: string; id: string }; version: number | null; state: string; affectedCount?: number };
type Response_ = {
  status: number; retryAfter: string | null;
  body: {
    data?: { operation: Operation; links: Link[] | null; expiresAt: string | null; skipped: Array<{ username: string; reason: string }> | null } & Json;
    error?: { code: string; message: string; fields: Array<{ path: string; code: string; message: string }> };
    meta: { replayed?: true };
  };
};

const unguessable = () => "kaze-" + randomBytes(12).toString("hex");
const params = (value: object) => ({ params: Promise.resolve(value) }) as never;
let nextIp = 0;
const ip = () => `198.51.100.${nextIp++ % 250 + 1}`;

async function signIn(username: string, password: string) {
  const response = await authPost(new Request(origin + "/api/auth/sign-in/username", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": ip() },
    body: JSON.stringify({ username, password }),
  }));
  const cookie = response.headers.getSetCookie()
    .find((value) => value.startsWith("__Secure-better-auth.session_token="))?.split(";", 1)[0] ?? "";
  return { status: response.status, text: await response.text(), cookie };
}

async function logIn(username: string) {
  const { status, cookie } = await signIn(username, credentials[username]);
  expect(status).toBe(200);
  return cookie;
}

function request(path: string, body: unknown, { cookie = "", key = randomUUID() as string, from = ip() } = {}) {
  return new Request(origin + path, {
    method: "POST",
    headers: {
      Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key, "X-Forwarded-For": from,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function read(response: Response): Promise<Response_> {
  return { status: response.status, retryAfter: response.headers.get("Retry-After"), body: await response.json() };
}

function entry(username: string, more: Json = {}): Json {
  return {
    username, displayName: `表示 ${username}`, baseRole: "student", isGraduating: false,
    privateRealName: `架空の実名 ${username}`, schoolReference: `DEMO-${username}`,
    department: null, entryYear: null, graduationYear: null, ...more,
  };
}

const issuePath = "/api/v1/admin/accounts";
async function issueRaw(body: unknown, options: { cookie?: string; key?: string } = {}) {
  return read(await issuePost(request(issuePath, body, { cookie: school, ...options }), {}));
}
const issue = (accounts: unknown[], options?: { cookie?: string; key?: string }) =>
  issueRaw({ accounts, schoolVerified: true, confirmed: true }, options);

async function reset(userId: string, expectedVersion: number, options: { cookie?: string; key?: string } = {}) {
  return read(await resetPost(request(`/api/v1/admin/users/${userId}/password-reset`, { expectedVersion, confirmed: true },
    { cookie: school, ...options }), params({ userId })));
}
async function resetBatch(batchId: string, usernames: string[], options: { cookie?: string; key?: string } = {}) {
  return read(await batchResetPost(request("/api/v1/admin/accounts/password-resets", { batchId, usernames, confirmed: true },
    { cookie: school, ...options }), {}));
}

const tokenOf = (link: Link) => {
  expect(link.setupUrl).toMatch(/^https:\/\/school\.example\/setup#[A-Za-z0-9_-]{43}$/);
  return link.setupUrl.split("#")[1];
};
type SetupOptions = { cookie?: string; key?: string; from?: string };
async function check(token: unknown, options?: SetupOptions) {
  return read(await checkPost(request("/api/v1/password-setup/check", { token }, options), {}));
}
async function setUp(token: unknown, newPassword: string, options?: SetupOptions) {
  return read(await setupPost(request("/api/v1/password-setup", { token, newPassword }, options), {}));
}

/** 1人を発行し、リンクのトークンを返す。 */
async function issueOne(username: string, more?: Json) {
  const response = await issue([entry(username, more)]);
  expect(response.status).toBe(201);
  const { operation, links } = response.body.data!;
  return { userId: links![0].userId, token: tokenOf(links![0]), batchId: operation.resource.id, link: links![0] };
}

async function snapshot(username: string) {
  const { rows: [row] } = await target.client.query(`
    SELECT a.password, to_jsonb(c) AS community, to_jsonb(l) AS link, to_jsonb(p) AS profile, to_jsonb(i) AS identity,
      (SELECT array_agg(s.id ORDER BY s.id) FROM session s WHERE s.user_id = u.id) AS sessions,
      (SELECT json_agg(json_build_array(g.action_type, g.actor_id, g.system_action, g.after_state) ORDER BY g.created_at, g.id)
        FROM audit_logs g WHERE g.target_id = u.id) AS audits
    FROM "user" u JOIN account a ON a.user_id = u.id JOIN community_users c ON c.user_id = u.id
      JOIN profiles p ON p.user_id = u.id JOIN identity_records i ON i.user_id = u.id
      LEFT JOIN password_setup_links l ON l.user_id = u.id
    WHERE u.username = $1`, [username]);
  return row as {
    password: string; community: { user_id: string; version: number; account_status: string; password_change_required: boolean };
    link: { token_hash: string; batch_id: string | null; expires_at: string; used_at: string | null } | null;
    profile: Json; identity: Json; sessions: string[] | null; audits: unknown[] | null;
  };
}

/** 発行に関わる表の件数。拒否した操作で何も作られていないことの確認に使う。 */
async function counts() {
  const { rows: [row] } = await target.client.query(`SELECT
    (SELECT count(*)::int FROM "user") AS users, (SELECT count(*)::int FROM account) AS accounts,
    (SELECT count(*)::int FROM community_users) AS community, (SELECT count(*)::int FROM identity_records) AS identities,
    (SELECT count(*)::int FROM profile_revisions) AS revisions, (SELECT count(*)::int FROM profiles) AS profiles,
    (SELECT count(*)::int FROM password_setup_links) AS links, (SELECT count(*)::int FROM audit_logs) AS audits,
    (SELECT count(*)::int FROM operation_receipts) AS receipts`);
  return row;
}

const schoolId = async () => (await snapshot("poc_school")).community.user_id;
const notFound = { status: 404, body: { error: { code: "NOT_FOUND", fields: [] } } };
const fieldCodes = (response: Response_) => response.body.error?.fields.map(({ path, code }) => `${path}:${code}`);
const failureKey = (username: string) =>
  "login-id:" + keyedDigest(process.env.BETTER_AUTH_SECRET!, "login-attempt", [username]);
async function failureCount(username: string) {
  const { rows } = await target.client.query<{ count: number }>("SELECT count FROM rate_limit WHERE key = $1", [failureKey(username)]);
  return rows[0]?.count ?? 0;
}

async function waitForBlocked(connections: number, timeout = 5_000, signal?: AbortSignal) {
  const deadline = Date.now() + timeout;
  while (!signal?.aborted) {
    const { rows: [{ blocked }] } = await pool.query<{ blocked: number }>(`SELECT count(*)::int AS blocked FROM pg_stat_activity
      WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`);
    if (blocked >= connections) return;
    if (Date.now() > deadline) throw new Error("ロックを待つ状態になりませんでした。");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** 利用者の行をロックした状態で2つの要求を順に待たせ、`first` → `second` の順に確定させる。 */
async function inOrder<A, B>(userId: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
  await target.client.query("BEGIN");
  await target.client.query("SELECT 1 FROM community_users WHERE user_id = $1 FOR UPDATE", [userId]);
  let committed = false;
  try {
    const one = first();
    await waitForBlocked(1);
    const two = second();
    await waitForBlocked(2);
    await target.client.query("COMMIT");
    committed = true;
    return await Promise.all([one, two]);
  } finally {
    if (!committed) await target.client.query("ROLLBACK");
  }
}

describe("発行（API-US-07）", () => {
  it("1人を発行し、本人が決めたパスワードでログインして利用できる（AC-01・19）", async () => {
    const response = await issue([entry("issue_one", {
      displayName: "  はな  ", isGraduating: true, department: "情報技術科", entryYear: 2023, graduationYear: 2027,
    })]);
    expect(response).toMatchObject({
      status: 201,
      body: { data: {
        operation: { resource: { type: "account_batch" }, version: null, state: "issued", affectedCount: 1 },
        links: [{ username: "issue_one", displayName: "はな", baseRole: "student", privateRealName: "架空の実名 issue_one" }],
        expiresAt: expect.any(String), skipped: null,
      } },
    });
    const { operation, links, expiresAt } = response.body.data!;
    const saved = await snapshot("issue_one");
    expect(saved).toMatchObject({
      community: {
        user_id: links![0].userId, base_role: "student", is_graduating: true, school_manager: false, app_manager: false,
        eligibility_status: "verified", provisioning_status: "ready", password_change_required: false, version: 1,
      },
      link: { batch_id: operation.resource.id, used_at: null },
      audits: [["account.issued", await schoolId(), false, { batchId: operation.resource.id }]],
    });
    const { rows: [life] } = await target.client.query(
      "SELECT expires_at, expires_at - created_at = interval '7 days' AS week FROM password_setup_links WHERE user_id = $1", [links![0].userId]);
    expect(life.week).toBe(true);
    expect(life.expires_at.toISOString()).toBe(expiresAt);

    // 設定するまでは、発行していないログインIDと同じ応答になる。
    const [before, unknown] = [await signIn("issue_one", unguessable()), await signIn("issue_none", unguessable())];
    expect([before.status, before.text]).toEqual([unknown.status, unknown.text]);
    expect(before.status).toBe(401);

    const token = tokenOf(links![0]);
    expect(await check(token)).toMatchObject({ status: 200, body: { data: { username: "issue_one" } } });
    const password = unguessable();
    const done = await setUp(token, password);
    expect(done).toMatchObject({ status: 200, body: { data: { resource: { type: "user", id: links![0].userId }, state: "set" } } });
    const { status, cookie } = await signIn("issue_one", password);
    expect(status).toBe(200);
    const me = await meGet(new Request(origin + "/api/v1/me", { headers: { Cookie: cookie } }), {});
    expect((await me.json()).data).toMatchObject({ access: "active", username: "issue_one", roles: { schoolManager: false, appManager: false } });
  });

  it("設定前のログインでも、発行していないログインIDと同じ回数だけハッシュを計算する（AC-19）", async () => {
    await issueOne("issue_timing");
    const spy = vi.spyOn(crypto, "scrypt");
    syncBuiltinESMExports();
    try {
      const calculations = [];
      for (const username of ["issue_timing", "issue_unknown"]) {
        spy.mockClear();
        expect((await signIn(username, unguessable())).status).toBe(401);
        calculations.push(spy.mock.calls.length);
      }
      expect(calculations).toEqual([1, 1]);
    } finally {
      spy.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it("認証ライブラリの登録処理と同じ内容の行を作る", async () => {
    const options = authOptions(drizzleAdapter(drizzle(pool), { provider: "pg", schema: authSchema }));
    const library = betterAuth({
      ...options, baseURL: origin, logger: { disabled: true },
      emailAndPassword: { ...options.emailAndPassword, disableSignUp: false },
    });
    await library.api.signUpEmail({ body: { username: "by_library", name: "同じ名前", email: "by_library@example.invalid", password: unguessable() } });
    await issueOne("by_issue", { displayName: "同じ名前" });
    const rows = async (username: string) => {
      const { rows: [row] } = await target.client.query(
        'SELECT to_jsonb(u) AS "user", to_jsonb(a) AS account FROM "user" u JOIN account a ON a.user_id = u.id WHERE u.username = $1', [username]);
      const mask = (value: Json) => Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
        item === row.user.id ? "<user>" : typeof item !== "string" ? item
          : key === "id" ? `<${item.length}>` : key.endsWith("_at") ? "<time>"
            : key === "password" ? item.replace(/[0-9a-f]/g, "0") : item.replaceAll(username, "<username>")]));
      expect(row.user.id).toMatch(/^[a-zA-Z0-9]{32}$/);
      return { user: mask(row.user), account: mask(row.account) };
    };
    expect(await rows("by_issue")).toEqual(await rows("by_library"));
    const { rows: [clock] } = await target.client.query(
      `SELECT abs(extract(epoch FROM a.created_at - b.created_at)) < 60 AS near FROM "user" a, "user" b WHERE a.username = 'by_library' AND b.username = 'by_issue'`);
    expect(clock.near).toBe(true);
  });

  it("各項目を上限まで4バイトの文字で入力した100人分を発行し、その間の通報も失敗しない（AC-02・14）", async () => {
    const wide = (length: number, index: number) => "𠮷".repeat(length - 3) + String(index).padStart(3, "0");
    const accounts = Array.from({ length: 100 }, (_, index) => entry(`bulk_${String(index).padStart(3, "0")}`.padEnd(30, "x"), {
      displayName: wide(50, index), privateRealName: wide(100, index), schoolReference: wide(100, index),
      department: "高度専門士情報科", entryYear: 2023, graduationYear: 2027,
    }));
    const reporter = await logIn("poc_s001");
    // アプリ管理者についての通報は学校管理者だけが扱うため、発行中の学校管理者が担当になる。
    const { community: { user_id: subject } } = await snapshot("poc_staff_mgr");
    let finished = false;
    const started = performance.now();
    const issuing = issue(accounts).finally(() => { finished = true; });
    const reports: number[] = [];
    do {
      reports.push((await reportPost(request("/api/v1/reports", {
        target: { type: "profile", id: subject }, reason: "spam", detail: null, confirmed: true,
      }, { cookie: reporter }), {})).status);
    } while (!finished);
    const response = await issuing;
    console.info(`100人の発行：${Math.round(performance.now() - started)}ミリ秒（並行した通報 ${reports.length}件）`);
    expect(new Set(reports)).toEqual(new Set([201]));
    const { rows: [assigned] } = await target.client.query(
      "SELECT assignee_id FROM report_cases c JOIN report_targets t ON t.id = c.target_id WHERE t.subject_user_id = $1", [subject]);
    expect(assigned.assignee_id).toBe(await schoolId());

    expect(response.status).toBe(201);
    const links = response.body.data!.links!;
    // 入力した順に、本人の実名・ログインIDとリンクを組にして返す。
    expect(links.map(({ username, privateRealName }) => [username, privateRealName]))
      .toEqual(accounts.map(({ username, privateRealName }) => [username, privateRealName]));
    expect(new Set(links.map(tokenOf)).size).toBe(100);
    for (const link of [links[0], links[99]]) {
      expect((await check(tokenOf(link))).body.data).toEqual({ username: link.username });
    }
    const { rows } = await target.client.query("SELECT DISTINCT password FROM account a JOIN \"user\" u ON u.id = a.user_id WHERE u.username LIKE 'bulk_%'");
    expect(rows).toHaveLength(1);
  });

  it("本文は256 KiBまで受け付け、超えたら413にする。他のAPIは128 KiBのまま", async () => {
    const body = JSON.stringify({ accounts: [], schoolVerified: true, confirmed: true });
    expect((await issueRaw(body + " ".repeat(256 * 1024 - body.length))).status).toBe(422);
    expect((await issueRaw(body + " ".repeat(256 * 1024 - body.length + 1))).status).toBe(413);
    const large = " ".repeat(128 * 1024 + 1);
    for (const response of [
      await batchResetPost(request("/x", large, { cookie: school }), {}),
      await graduationPost(request("/x", large, { cookie: school }), {}),
      await setupPost(request("/x", large), {}),
    ]) expect(response.status).toBe(413);
  });

  it("1件でも誤りがあれば誰も発行せず、行と項目をまとめて返す（AC-03・05・10）", async () => {
    const before = await counts();
    const response = await issue([
      entry("bad_ok"),
      entry("Bad_Upper"),
      entry("bad_blank", { privateRealName: "  ", displayName: "姓\n名" }),
      entry("bad_ok", { department: "IT学科（架空）" }),
      entry("bad_role", { baseRole: "staff", isGraduating: true }),
      entry("bad_order", { entryYear: 2026, graduationYear: 2025 }),
      entry("bad_type", { baseRole: "teacher", entryYear: "2026" }),
      entry("bad_grant", { schoolManager: true, appManager: true }),
    ]);
    expect(response.status).toBe(422);
    expect(fieldCodes(response)!.sort()).toEqual([
      "accounts.1.username:invalid",
      "accounts.2.displayName:custom", "accounts.2.privateRealName:custom",
      "accounts.3.department:invalid", "accounts.3.username:duplicate",
      "accounts.4.isGraduating:not_student",
      "accounts.5.graduationYear:before_entry",
      "accounts.6.baseRole:invalid_value", "accounts.6.entryYear:invalid_type",
      "accounts.7:unknown_field",
    ]);
    for (const accounts of [[], Array.from({ length: 101 }, (_, index) => entry(`many_${index}`)), [null], [{}]]) {
      expect((await issue(accounts)).status).toBe(422);
    }
    expect((await issueRaw({ accounts: [entry("bad_ok")], schoolVerified: false, confirmed: true })).status).toBe(422);
    expect((await issueRaw({ accounts: [entry("bad_ok")], schoolVerified: true })).status).toBe(422);

    // 発行済みのログインIDは、該当する行をすべて示す。
    const taken = await issue([entry("poc_s001"), entry("bad_ok"), entry("poc_school")]);
    expect(taken).toMatchObject({ status: 409, body: { error: { code: "USERNAME_TAKEN" } } });
    expect(fieldCodes(taken)).toEqual(["accounts.0.username:taken", "accounts.2.username:taken"]);
    expect(await counts()).toEqual(before);
  });

  it("途中で失敗したら、どの表にも残さない（AC-05）", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const before = await counts();
    await target.client.query("ALTER TABLE password_setup_links ADD CONSTRAINT stop_links CHECK (batch_id IS NULL) NOT VALID");
    try {
      expect((await issue([entry("rollback_1"), entry("rollback_2")])).status).toBe(500);
    } finally {
      await target.client.query("ALTER TABLE password_setup_links DROP CONSTRAINT stop_links");
    }
    expect(await counts()).toEqual(before);
  });

  it("年度の範囲は、日本時間の4月1日に1つ進む", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 範囲の外だけを確かめ、発行はしない（内側は、もう1つの誤りだけが返ることで分かる）。
    const errors = async (now: string, entryYear: number, graduationYear: number) => {
      vi.setSystemTime(new Date(now));
      return fieldCodes(await issue([entry("INVALID", { entryYear, graduationYear })]))!
        .filter((code) => code.endsWith("Year:out_of_range")).map((code) => code.split(/[.:]/)[2]);
    };
    try {
      // セッションの期限と関係なく入力だけを確かめるため、発行時の時刻の近くで切り替わりを再現する。
      const { rows: [{ year }] } = await target.client.query<{ year: number }>("SELECT extract(year FROM now())::int AS year");
      await target.client.query("UPDATE session SET expires_at = '2100-01-01' WHERE user_id = $1", [await schoolId()]);
      const next = year + 1;
      const before = `${next}-03-31T14:59:59Z`;
      const after = `${next}-03-31T15:00:00Z`;
      expect(await errors(before, next, next + 3)).toEqual([]);
      expect(await errors(before, next + 1, next + 4)).toEqual(["entryYear", "graduationYear"]);
      expect(await errors(after, next + 1, next + 4)).toEqual([]);
      expect(await errors(after, next + 2, next + 5)).toEqual(["entryYear", "graduationYear"]);
      expect(await errors(after, 2023, 2024)).toEqual([]);
      expect(await errors(after, 2022, 2023)).toEqual(["entryYear", "graduationYear"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("同じログインIDを同時に発行しても、1件だけが成功する（AC-06）", async () => {
    const responses = await Promise.all([
      issue([entry("race_a"), entry("race_same"), entry("race_b")]),
      issue([entry("race_d"), entry("race_same"), entry("race_c")]),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    const { rows } = await target.client.query("SELECT username FROM \"user\" WHERE username LIKE 'race\\_%' ORDER BY username");
    expect(rows).toHaveLength(3);
  });

  it("並行する2つの発行が同じログインIDを逆の順に含んでも、互いに待ち合わない", async () => {
    const other = await promoteSchoolManager("poc_staff");
    const names = Array.from({ length: 30 }, (_, index) => `cross_${index}`);
    const responses = await Promise.all([
      issue(names.map((name) => entry(name))), issue([...names].reverse().map((name) => entry(name)), { cookie: other }),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
  });

  it("再送では二重に発行せず、リンクも返さない（AC-11）", async () => {
    const key = randomUUID();
    const accounts = [entry("replay_1"), entry("replay_2")];
    const first = await issue(accounts, { key });
    const before = await counts();
    const again = await issue(accounts, { key });
    expect(again).toMatchObject({
      status: 201, body: { data: { operation: first.body.data!.operation, links: null, expiresAt: null, skipped: null }, meta: { replayed: true } },
    });
    expect(await issue([entry("replay_1")], { key })).toMatchObject({ status: 409, body: { error: { code: "IDEMPOTENCY_KEY_REUSED" } } });
    expect(await counts()).toEqual(before);
  });
});

/** 学校職員に学校管理者の権限を付け、ログインしたセッションを返す。 */
async function promoteSchoolManager(username: string) {
  await target.client.query('UPDATE community_users SET school_manager = true WHERE user_id = (SELECT id FROM "user" WHERE username = $1)', [username]);
  return logIn(username);
}

describe("発行と再発行の権限", () => {
  it("学校管理者以外と未ログインをすべて拒否し、何も変えない（AC-09）", async () => {
    const { userId, batchId } = await issueOne("auth_target");
    // 別のテストで付けた学校管理者の権限を外し、管理権限のない学校職員に戻す。
    await target.client.query('UPDATE community_users SET school_manager = false WHERE user_id = (SELECT id FROM "user" WHERE username = $1)', ["poc_staff"]);
    const actors: Array<[string, string, number]> = [["", "AUTH_REQUIRED", 401]];
    for (const username of ["poc_s_mgr", "poc_a_mgr", "poc_staff_mgr", "poc_staff", "poc_s001", "poc_a001"]) {
      actors.push([await logIn(username), "FORBIDDEN", 403]);
    }
    actors.push([await logIn("poc_suspended"), "ACCOUNT_SUSPENDED", 403]);
    const before = [await counts(), await snapshot("auth_target")];
    for (const [cookie, code, status] of actors) {
      for (const response of [
        await issue([entry("auth_new")], { cookie }), await reset(userId, 1, { cookie }), await resetBatch(batchId, ["auth_target"], { cookie }),
      ]) expect(response).toMatchObject({ status, body: { error: { code } } });
    }
    expect([await counts(), await snapshot("auth_target")]).toEqual(before);
  });
});

describe("個別の再発行（API-US-08）", () => {
  it("旧パスワード・全セッション・前のリンクを無効にし、所属・プロフィールは変えない（AC-07）", async () => {
    const { userId, token } = await issueOne("reset_one");
    const password = unguessable();
    expect((await setUp(token, password)).status).toBe(200);
    const sessions = [await signIn("reset_one", password), await signIn("reset_one", password)];
    const before = await snapshot("reset_one");
    expect(before.sessions).toHaveLength(2);

    const response = await reset(userId, 1);
    expect(response).toMatchObject({
      status: 200, body: { data: {
        operation: { resource: { type: "user", id: userId }, version: 2, state: "reset" },
        links: [{ userId, username: "reset_one" }], skipped: null,
      } },
    });
    const after = await snapshot("reset_one");
    expect(after).toMatchObject({ sessions: null, link: { batch_id: null, used_at: null }, profile: before.profile, identity: before.identity });
    expect(after.community).toEqual({ ...before.community, version: 2 });
    expect(after.audits!.at(-1)).toEqual(["account.password_reset", await schoolId(), false, null]);
    for (const { cookie } of sessions) {
      expect((await meGet(new Request(origin + "/api/v1/me", { headers: { Cookie: cookie } }), {})).status).toBe(401);
    }
    expect((await signIn("reset_one", password)).status).toBe(401);
    expect(await check(token)).toMatchObject(notFound);
    const next = unguessable();
    expect((await setUp(tokenOf(response.body.data!.links![0]), next)).status).toBe(200);
    expect((await signIn("reset_one", next)).status).toBe(200);
  });

  it("版の不一致・学校管理者・未完了・存在しない対象を拒否し、再送ではリンクを返さない", async () => {
    const { userId, token } = await issueOne("reset_rules");
    const before = await snapshot("reset_rules");
    expect(await reset(userId, 2)).toMatchObject({ status: 409, body: { error: { code: "VERSION_CONFLICT" } } });
    expect(await reset(await schoolId(), 1)).toMatchObject({ status: 403, body: { error: { code: "FORBIDDEN" } } });
    expect(await reset("no-such-user", 1)).toMatchObject(notFound);
    await target.client.query("UPDATE community_users SET provisioning_status = 'pending' WHERE user_id = $1", [userId]);
    expect(await reset(userId, 1)).toMatchObject({ status: 409, body: { error: { code: "STATE_CONFLICT" } } });
    // 発行未完了の利用者のリンクは使えない。
    expect(await check(token)).toMatchObject(notFound);
    expect(await setUp(token, unguessable())).toMatchObject(notFound);
    await target.client.query("UPDATE community_users SET provisioning_status = 'ready' WHERE user_id = $1", [userId]);
    expect(await snapshot("reset_rules")).toEqual(before);

    const key = randomUUID();
    expect((await reset(userId, 1, { key })).status).toBe(200);
    const saved = await snapshot("reset_rules");
    expect(await reset(userId, 1, { key })).toMatchObject({
      status: 200, body: { data: { operation: { version: 2 }, links: null, expiresAt: null }, meta: { replayed: true } },
    });
    expect(await snapshot("reset_rules")).toEqual(saved);
  });

  it("停止を解除せず、非表示中の表示名を返さない（AC-20・21）", async () => {
    const suspended = await snapshot("poc_suspended");
    const response = await reset(suspended.community.user_id, suspended.community.version);
    const password = unguessable();
    expect((await setUp(tokenOf(response.body.data!.links![0]), password)).status).toBe(200);
    expect((await snapshot("poc_suspended")).community.account_status).toBe("suspended");
    const { cookie } = await signIn("poc_suspended", password);
    const me = await meGet(new Request(origin + "/api/v1/me", { headers: { Cookie: cookie } }), {});
    expect((await me.json()).data).toMatchObject({ access: "suspended" });

    const hidden = await snapshot("poc_hidden");
    const result = await reset(hidden.community.user_id, hidden.community.version);
    expect(result.body.data!.links).toMatchObject([{ username: "poc_hidden", displayName: null, privateRealName: hidden.identity.private_real_name }]);
    expect(JSON.stringify(result.body)).not.toContain("ゆう");
  });
});

describe("一括再発行（API-US-09）", () => {
  it("使われていないリンクだけを発行し直し、対象外は理由を返して変えない（AC-08）", async () => {
    const names = ["batch_unset", "batch_expired", "batch_done", "batch_again", "batch_hidden"];
    const issued = await issue(names.map((name) => entry(name)));
    const batchId = issued.body.data!.operation.resource.id;
    const links = new Map(issued.body.data!.links!.map((link) => [link.username, link]));
    await target.client.query("UPDATE password_setup_links SET expires_at = now() - interval '1 second' WHERE user_id = $1", [links.get("batch_expired")!.userId]);
    await target.client.query("UPDATE community_users SET profile_state = 'hidden' WHERE user_id = $1", [links.get("batch_hidden")!.userId]);
    expect((await setUp(tokenOf(links.get("batch_done")!), unguessable())).status).toBe(200);
    const again = await reset(links.get("batch_again")!.userId, 1);

    // 画面を閉じた後は、監査ログの一括処理IDから発行し直す。
    const audit = await (await auditGet(new Request(origin + "/api/v1/admin/audit-logs?limit=50", { headers: { Cookie: school } }), {})).json();
    const recorded = audit.data.items.find((log: { actionType: string; target: { id: string } }) =>
      log.actionType === "account.issued" && log.target.id === links.get("batch_unset")!.userId);
    expect(recorded.afterState).toEqual({ batchId });

    const untouched = async () => [await snapshot("batch_done"), await snapshot("batch_again"), await snapshot("poc_school")];
    const before = await untouched();
    const key = randomUUID();
    // 名前の順が入れ替わっていても、リンクは登録済みの本人の実名と組になる（AC-21）。
    const requested = ["poc_school", "batch_hidden", "batch_none", "batch_expired", "batch_again", "batch_done", "batch_unset"];
    const response = await resetBatch(recorded.afterState.batchId, requested, { key });
    expect(response).toMatchObject({ status: 200, body: { data: { operation: { version: null, state: "reset", affectedCount: 3 } } } });
    const { operation, links: renewed, skipped } = response.body.data!;
    expect(operation.resource).toEqual({ type: "account_batch", id: expect.not.stringMatching(batchId) });
    expect(skipped).toEqual([
      { username: "poc_school", reason: "not_allowed" }, { username: "batch_none", reason: "not_found" },
      { username: "batch_again", reason: "batch_mismatch" }, { username: "batch_done", reason: "already_set" },
    ]);
    expect(renewed!.map(({ username, privateRealName, displayName }) => [username, privateRealName, displayName])).toEqual([
      ["batch_hidden", "架空の実名 batch_hidden", null],
      ["batch_expired", "架空の実名 batch_expired", "表示 batch_expired"],
      ["batch_unset", "架空の実名 batch_unset", "表示 batch_unset"],
    ]);
    expect(await untouched()).toEqual(before);
    expect((await check(tokenOf(again.body.data!.links![0]))).status).toBe(200);
    for (const link of renewed!) {
      expect((await check(tokenOf(link))).body.data).toEqual({ username: link.username });
      expect(await check(tokenOf(links.get(link.username)!))).toMatchObject(notFound);
      expect(await snapshot(link.username)).toMatchObject({ community: { version: 2 }, link: { batch_id: operation.resource.id } });
    }
    expect((await snapshot("batch_unset")).audits!.at(-1))
      .toEqual(["account.password_reset", await schoolId(), false, { batchId: operation.resource.id }]);

    expect(await resetBatch(recorded.afterState.batchId, requested, { key })).toMatchObject({
      status: 200, body: { data: { operation, links: null, expiresAt: null, skipped: null }, meta: { replayed: true } },
    });
    // 全員が対象外でも失敗にしない。元の番号では、発行し直したリンクを無効にできない。
    expect(await resetBatch(batchId, ["batch_unset", "batch_done"])).toMatchObject({
      status: 200, body: { data: { operation: { affectedCount: 0 }, links: [], expiresAt: null,
        skipped: [{ reason: "batch_mismatch" }, { reason: "already_set" }] } },
    });
    expect((await check(tokenOf(renewed![2]))).status).toBe(200);
  });

  it("同じ番号で同時に発行し直しても、1人につき一方だけが成功する（AC-08）", async () => {
    const names = Array.from({ length: 5 }, (_, index) => `twice_${index}`);
    const issued = await issue(names.map((name) => entry(name)));
    const batchId = issued.body.data!.operation.resource.id;
    const responses = await Promise.all([resetBatch(batchId, names), resetBatch(batchId, [...names].reverse())]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    const links = responses.flatMap(({ body }) => body.data!.links!);
    expect(links.map(({ username }) => username).sort()).toEqual(names);
    for (const link of links) expect((await check(tokenOf(link))).status).toBe(200);
  });

  it("重複・0件・101件・形式の誤りを422にする", async () => {
    const batchId = randomUUID();
    expect(fieldCodes(await resetBatch(batchId, ["same_id", "same_id"]))).toEqual(["usernames.1:duplicate"]);
    for (const [id, names] of [[batchId, []], [batchId, Array.from({ length: 101 }, (_, i) => `name_${i}`)], ["x", ["name_1"]], [batchId, ["A"]]] as const) {
      expect((await resetBatch(id, [...names])).status).toBe(422);
    }
  });
});

describe("設定用リンク（API-SET-01・02）", () => {
  it("使えないリンクはどれも同じ404にし、開いただけでは使用済みにしない（AC-17）", async () => {
    const used = await issueOne("link_used");
    const expired = await issueOne("link_expired");
    const replaced = await issueOne("link_replaced");
    expect((await check(used.token)).status).toBe(200);
    expect((await check(used.token)).status).toBe(200);
    expect((await setUp(used.token, unguessable())).status).toBe(200);
    await target.client.query("UPDATE password_setup_links SET expires_at = clock_timestamp() WHERE user_id = $1", [expired.userId]);
    expect((await reset(replaced.userId, 1)).status).toBe(200);
    const before = [await snapshot("link_used"), await snapshot("link_expired"), await snapshot("link_replaced")];
    const tokens = [used.token, expired.token, replaced.token, randomBytes(32).toString("base64url"), "", "形式の誤り", used.token + "x"];
    for (const token of tokens) {
      // 条件に合わないパスワードでも、リンクが使えないことだけを返す。
      for (const response of [await check(token), await setUp(token, unguessable()), await setUp(token, "short")]) {
        expect(response).toMatchObject(notFound);
        expect(response.body.error!.message).toBe("対象が見つかりません。");
      }
    }
    expect([await snapshot("link_used"), await snapshot("link_expired"), await snapshot("link_replaced")]).toEqual(before);
    expect((await check(undefined)).status).toBe(422);
  });

  it("条件に合わないパスワードを項目ごとに返し、リンクは使えるままにする", async () => {
    const { token } = await issueOne("link_rules");
    for (const [password, code] of [
      ["a7-bq9-zk3x", "too_short"], ["a7-bq9-zk𠮷", "too_short"], ["a7".repeat(63) + "x𠮷", "too_long"],
      ["xx-ＬＩＮＫ_rules-xx", "contains_username"], ["Ｐassword1234", "too_common"],
    ]) {
      const response = await setUp(token, password);
      expect(response.status).toBe(422);
      expect(fieldCodes(response)).toEqual([`newPassword:${code}`]);
    }
    // UTF-16で12、コードポイントで11。
    const password = "a7-bq9-zk3𠮷";
    expect((await setUp(token, password)).status).toBe(200);
    expect((await signIn("link_rules", password)).status).toBe(200);
  });

  it("成功した設定の再送は200、違う内容は409、違うキーは404にし、再送では何も変えない（AC-18）", async () => {
    const { userId, token } = await issueOne("link_replay");
    for (let i = 0; i < 3; i++) await signIn("link_replay", unguessable());
    expect(await failureCount("link_replay")).toBe(3);
    const [key, password] = [randomUUID(), unguessable()];
    const first = await setUp(token, password, { key });
    expect(first.status).toBe(200);
    expect(await failureCount("link_replay")).toBe(0);
    expect((await signIn("link_replay", password)).status).toBe(200);
    await signIn("link_replay", unguessable());
    await target.client.query("UPDATE password_setup_links SET expires_at = now() - interval '1 day' WHERE user_id = $1", [userId]);
    const before = await snapshot("link_replay");
    expect(before.sessions).toHaveLength(1);
    expect(before.audits!.at(-1)).toEqual(["account.password_setup", userId, false, null]);

    const again = await setUp(token, password, { key });
    expect(again).toMatchObject({ status: 200, body: { data: first.body.data, meta: { replayed: true } } });
    expect(await setUp(token, unguessable(), { key })).toMatchObject({ status: 409, body: { error: { code: "IDEMPOTENCY_KEY_REUSED" } } });
    expect(await setUp(token, password)).toMatchObject(notFound);
    expect(await snapshot("link_replay")).toEqual(before);
    expect(await failureCount("link_replay")).toBe(1);

    expect((await reset(userId, 1)).status).toBe(200);
    expect(await setUp(token, password, { key })).toMatchObject(notFound);
  });

  it("違うキーで同時に設定しても一方だけが成功し、同じキーなら両方が同じ結果になる（AC-18）", async () => {
    const { userId, token } = await issueOne("link_race");
    const passwords = [unguessable(), unguessable()];
    const [won, lost] = await inOrder(userId, () => setUp(token, passwords[0]), () => setUp(token, passwords[1]));
    expect(won.status).toBe(200);
    expect(lost).toMatchObject(notFound);
    expect((await signIn("link_race", passwords[0])).status).toBe(200);
    expect((await signIn("link_race", passwords[1])).status).toBe(401);

    const same = await issueOne("link_same");
    const key = randomUUID();
    const [one, two] = await inOrder(same.userId, () => setUp(same.token, passwords[0], { key }), () => setUp(same.token, passwords[0], { key }));
    expect([one.status, two.status, two.body.meta.replayed]).toEqual([200, 200, true]);
    expect((await snapshot("link_same")).audits).toHaveLength(2);
  });

  it("設定と再発行を同時に行うと確定した順に従い、前のリンクは戻らない（AC-22）", async () => {
    const early = await issueOne("order_set");
    const password = unguessable();
    const [set, renewed] = await inOrder(early.userId, () => setUp(early.token, password), () => reset(early.userId, 1));
    expect([set.status, renewed.status]).toEqual([200, 200]);
    expect((await signIn("order_set", password)).status).toBe(401);
    expect(await check(early.token)).toMatchObject(notFound);
    expect((await check(tokenOf(renewed.body.data!.links![0]))).status).toBe(200);

    const late = await issueOne("order_reset");
    const [reissued, refused] = await inOrder(late.userId, () => reset(late.userId, 1), () => setUp(late.token, password));
    expect(reissued.status).toBe(200);
    expect(refused).toMatchObject(notFound);
    expect((await signIn("order_reset", password)).status).toBe(401);
    expect((await check(tokenOf(reissued.body.data!.links![0]))).status).toBe(200);
  });

  it("コマンドで再発行した後は、以前のリンクを使えず、先に開いていた画面からは再発行できない（AC-15・22）", async () => {
    const { token, batchId, userId } = await issueOne("link_command");
    const output = join(directory, "command.json");
    expectExit(runAccountTask("account:reset-password", ["--username", "link_command", "--output", output], {
      DATABASE_URL_DIRECT: target.url.toString(), BETTER_AUTH_URL: "http://localhost:3000",
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET!,
    }), 0);
    expect(await check(token)).toMatchObject(notFound);
    expect(await setUp(token, unguessable())).toMatchObject(notFound);
    expect((await snapshot("link_command")).link).toBeNull();
    expect((await resetBatch(batchId, ["link_command"])).body.data!.skipped).toEqual([{ username: "link_command", reason: "batch_mismatch" }]);
    const { password } = JSON.parse(await readFile(output, "utf8"));
    const before = await snapshot("link_command");
    expect(await reset(userId, 1)).toMatchObject({ status: 409, body: { error: { code: "VERSION_CONFLICT" } } });
    expect(await snapshot("link_command")).toEqual(before);
    expect((await signIn("link_command", password)).status).toBe(200);
    // 画面を読み直せば、再発行できる。
    expect((await reset(userId, 2)).status).toBe(200);
    expect((await signIn("link_command", password)).status).toBe(401);
  }, 60_000);

  it("コマンドが対象を探した後に同じログインIDが発行されても、再発行せず、発行されたリンクはそのまま使える（AC-22）", async () => {
    const username = "link_command_race";
    const output = join(directory, "command-race.json");
    // 認証情報の表をロックし、コマンドが利用者を探し終えて認証情報を読む直前で止めた間に、発行を確定させる。
    const { command, token } = await drizzle(target.client).transaction(async (tx) => {
      await tx.execute("LOCK TABLE account IN EXCLUSIVE MODE");
      const running = startAccountTask("account:reset-password", ["--username", username, "--output", output], {
        DATABASE_URL_DIRECT: target.url.toString(), BETTER_AUTH_URL: "http://localhost:3000",
        BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET!,
      });
      // 対象がいないと分かった時点で終わる場合は、ロックを待たない。
      const finished = new AbortController();
      const blocked = waitForBlocked(1, 30_000, finished.signal);
      try {
        await Promise.race([running, blocked]);
      } finally {
        // コマンドが先に終わったら、ロックの確認も止める。
        finished.abort();
        await blocked;
      }
      const { data } = await issueAccounts(tx as never, {
        actorId: await schoolId(), request: { requestKey: randomUUID(), method: "POST", path: issuePath },
        body: { accounts: [entry(username)], schoolVerified: true, confirmed: true } as never,
      });
      return { command: running, token: tokenOf(data.links![0]) };
    });
    const result = await command;
    expectExit(result, 1);
    expect(result.stderr).toContain("再発行できる学校発行アカウントが見つかりません");
    await expect(readFile(output)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await snapshot(username)).audits).toHaveLength(1);
    const password = unguessable();
    expect((await setUp(token, password)).status).toBe(200);
    expect((await signIn(username, password)).status).toBe(200);
  }, 60_000);

  it("別のアカウントでログイン中でも、リンクの対象者だけを更新する（AC-23）", async () => {
    const cookie = await logIn("poc_s002");
    const before = await snapshot("poc_s002");
    const { token } = await issueOne("link_other");
    const password = unguessable();
    expect((await check(token, { cookie })).body.data).toEqual({ username: "link_other" });
    expect((await setUp(token, password, { cookie })).status).toBe(200);
    expect(await snapshot("poc_s002")).toEqual(before);
    expect((await signIn("link_other", password)).status).toBe(200);
  });

  it("送信元IPごとに、2つのAPIを別々に数えて制限する", async () => {
    const { window, max } = setupRateLimit;
    expect([window, max]).toEqual([60, 300]);
    const from = "203.0.113.77";
    const { token } = await issueOne("link_limit");
    expect((await check(token, { from })).status).toBe(200);
    await target.client.query("UPDATE rate_limit SET count = $1 WHERE key = $2", [max, `password-setup-check:${from}`]);
    const limited = await check(token, { from });
    expect(limited).toMatchObject({ status: 429, body: { error: { code: "RATE_LIMITED" } } });
    expect(Number(limited.retryAfter)).toBeGreaterThan(0);
    expect((await check(token)).status).toBe(200);
    expect((await setUp(token, unguessable(), { from })).status).toBe(200);
  });

  it("別のオリジンと、再送キーのない要求を拒否する", async () => {
    for (const post of [checkPost, setupPost]) {
      expect((await post(new Request(origin + "/x", {
        method: "POST", headers: { Origin: "https://other.example", "Content-Type": "application/json", "Idempotency-Key": randomUUID() }, body: "{}",
      }), {})).status).toBe(403);
      expect((await post(new Request(origin + "/x", {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}",
      }), {})).status).toBe(400);
    }
  });
});

it("リンク・トークン・パスワードを、DBの記録とログに残さない（AC-11）", async () => {
  const lines: unknown[] = [];
  for (const method of ["log", "info", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation((...line) => { lines.push(line); });
  const { userId, token, batchId } = await issueOne("secret_one");
  const renewed = tokenOf((await resetBatch(batchId, ["secret_one"])).body.data!.links![0]);
  const password = unguessable();
  await check(renewed);
  // 書き込みの途中で失敗させ、エラーのログにも出ないことを確かめる。
  await target.client.query("ALTER TABLE password_setup_links ADD CONSTRAINT stop_use CHECK (used_at IS NULL) NOT VALID");
  expect((await setUp(renewed, password)).status).toBe(500);
  await target.client.query("ALTER TABLE password_setup_links DROP CONSTRAINT stop_use");
  expect((await setUp(renewed, password)).status).toBe(200);
  const reset1 = tokenOf((await reset(userId, 2)).body.data!.links![0]);

  const { rows: tables } = await target.client.query<{ name: string }>("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'");
  let database = "";
  for (const { name } of tables) {
    const { rows: [{ dump }] } = await target.client.query(`SELECT coalesce(string_agg(row_to_json(t)::text, ''), '') AS dump FROM public."${name}" t`);
    database += dump;
  }
  const output = inspect(lines, { depth: null, showHidden: true });
  expect(lines.length).toBeGreaterThan(0);
  for (const secret of [token, renewed, reset1, password]) {
    expect({ database: database.includes(secret), log: output.includes(secret) }).toEqual({ database: false, log: false });
  }
});
