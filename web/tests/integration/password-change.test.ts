import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedDevelopmentData } from "../../scripts/development-seed";
import { migrateDatabase } from "../../scripts/lib/database-management";
import { POST as authPost } from "../../src/app/api/auth/[...auth]/route";
import { GET as meGet } from "../../src/app/api/v1/me/route";
import { POST as passwordPost } from "../../src/app/api/v1/me/password/route";
import { keyedDigest } from "../../src/auth/keyed-digest";
import { loginAttemptLimit, loginAttempts } from "../../src/auth/login-attempt-limit";
import { requireScreenViewer } from "../../src/auth/screen";
import { expectExit, runAccountTask } from "./account-task";
import { endPool, isolatedDatabase } from "./isolated-database";

vi.setConfig({ testTimeout: 30_000 });

const origin = "https://school.example";
/** UTF-16 で2単位、コードポイントで1つの文字。 */
const pair = "𠮷";
let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;
const screen = vi.hoisted(() => ({ headers: new Headers() }));

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));
vi.mock("next/headers", () => ({ headers: async () => screen.headers }));
vi.mock("next/navigation", () => ({
  redirect: (path: string): never => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { path });
  },
}));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString() });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-password-test-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  credentials = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8"));
}, 60_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await endPool(pool);
  if (credentialsDir) await rm(credentialsDir, { recursive: true, force: true });
  await target?.dispose();
});

const unguessable = () => "kaze-" + randomBytes(12).toString("hex");
let nextIp = 1;

async function signIn(username: string, password: string, ip = `198.51.100.${nextIp++ % 250}`) {
  const response = await authPost(new Request(origin + "/api/auth/sign-in/username", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": ip },
    body: JSON.stringify({ username, password }),
  }));
  const cookie = response.headers.getSetCookie()
    .find((value) => value.startsWith("__Secure-better-auth.session_token="))?.split(";", 1)[0] ?? "";
  return { status: response.status, body: await response.json(), retryAfter: response.headers.get("Retry-After"), cookie };
}

async function logIn(username: string) {
  const { status, cookie } = await signIn(username, credentials[username]);
  expect(status).toBe(200);
  return cookie;
}

async function change(cookie: string, body: object, key: string = randomUUID()) {
  const response = await passwordPost(new Request(origin + "/api/v1/me/password", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  }), {});
  return { status: response.status, body: await response.json(), retryAfter: response.headers.get("Retry-After") };
}

async function me(cookie: string) {
  const response = await meGet(new Request(origin + "/api/v1/me", { headers: { Cookie: cookie } }), {});
  return { status: response.status, data: (await response.json()).data };
}

async function openScreen(cookie: string, path: string): Promise<string | null> {
  screen.headers = new Headers({ Cookie: cookie });
  try {
    await requireScreenViewer(path);
    return null;
  } catch (error) {
    if (error instanceof Error && "path" in error && typeof error.path === "string") return error.path;
    throw error;
  }
}

async function userIdOf(username: string) {
  return (await target.client.query<{ id: string }>('SELECT id FROM "user" WHERE username = $1', [username])).rows[0].id;
}

/** 変更の前後で比べる、パスワード・状態・セッション・監査・操作記録。 */
async function snapshot(username: string) {
  const id = await userIdOf(username);
  const { rows: [state] } = await target.client.query(`
    SELECT a.password, c.password_change_required AS required, c.version,
      (SELECT array_agg(s.id ORDER BY s.id) FROM session s WHERE s.user_id = c.user_id) AS sessions,
      (SELECT count(*)::int FROM audit_logs l WHERE l.target_id = c.user_id AND l.action_type = 'account.password_changed') AS audits,
      (SELECT count(*)::int FROM operation_receipts o WHERE o.actor_id = c.user_id) AS receipts
    FROM community_users c JOIN account a ON a.user_id = c.user_id WHERE c.user_id = $1`, [id]);
  return state as { password: string; required: boolean; version: number; sessions: string[] | null; audits: number; receipts: number };
}

async function requireChange(username: string) {
  await target.client.query("UPDATE community_users SET password_change_required = true WHERE user_id = $1", [await userIdOf(username)]);
}

/** 制限中かどうかにかかわらず、ログインIDごとに数えている失敗回数。 */
async function failureCount(username: string) {
  const key = "login-id:" + keyedDigest(process.env.BETTER_AUTH_SECRET!, "login-attempt", [username]);
  const { rows } = await target.client.query<{ count: number }>("SELECT count FROM rate_limit WHERE key = $1", [key]);
  return rows[0]?.count ?? 0;
}

/** ロックを待つ接続が、指定した数になるまで待つ。 */
async function waitForBlocked(connections: number) {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const { rows: [{ blocked }] } = await pool.query<{ blocked: number }>(`
      SELECT count(*)::int AS blocked FROM pg_stat_activity
      WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`);
    if (blocked >= connections) return;
    if (Date.now() > deadline) throw new Error("ロックを待つ状態になりませんでした。");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** 指定した表への追加を、テストがロックを放すまで止める。途中の状態で止めて、並行する処理の順序を固定するために使う。 */
async function pauseInserts(table: "session" | "audit_logs") {
  await target.client.query("SELECT pg_advisory_lock(169)");
  await target.client.query(`
    CREATE FUNCTION pause_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(169); RETURN NEW; END; $$;
    CREATE TRIGGER pause_insert BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION pause_insert();`);
  let paused = true;
  const resume = async () => {
    if (paused) await target.client.query("SELECT pg_advisory_unlock(169)");
    paused = false;
  };
  return {
    resume,
    async dispose() {
      await resume();
      await target.client.query(`DROP TRIGGER pause_insert ON ${table}; DROP FUNCTION pause_insert()`);
    },
  };
}

const fieldCodes = (response: { body: { error?: { fields?: Array<{ path: string; code: string }> } } }) =>
  response.body.error?.fields?.map(({ path, code }) => `${path}:${code}`);

it("seed の利用者はすべて変更不要のままにする（AC-10）", async () => {
  const { rows } = await target.client.query("SELECT DISTINCT password_change_required AS required FROM community_users");
  expect(rows).toEqual([{ required: false }]);
});

it("本人が変更でき、新しいパスワードだけでログインでき、ほかの端末のセッションだけを無効にする（AC-01・02）", async () => {
  const username = "poc_s001";
  const [current, other] = [await logIn(username), await logIn(username)];
  const bystander = await logIn("poc_s002");
  const before = await snapshot(username);
  const newPassword = unguessable();

  const response = await change(current, { currentPassword: credentials[username], newPassword });
  const userId = await userIdOf(username);
  expect(response).toMatchObject({
    status: 200, body: { data: { resource: { type: "user", id: userId }, version: before.version, state: "changed" } },
  });
  expect((await me(current)).status).toBe(200);
  expect((await me(other)).status).toBe(401);
  expect((await me(bystander)).status).toBe(200);
  expect((await signIn(username, credentials[username])).status).toBe(401);
  expect((await signIn(username, newPassword)).status).toBe(200);
  expect(await snapshot(username)).toMatchObject({ version: before.version, required: false, audits: 1 });
  const { rows } = await target.client.query(
    "SELECT actor_id, system_action, target_type, before_state, after_state, public_reason FROM audit_logs WHERE target_id = $1 AND action_type = 'account.password_changed'", [userId]);
  expect(rows).toEqual([{
    actor_id: userId, system_action: false, target_type: "user", before_state: null, after_state: null, public_reason: null,
  }]);
  credentials[username] = newPassword;
});

describe("パスワードの変更が必要な利用者", () => {
  it("状態確認・変更・ログアウト以外の画面とAPIをすべて拒否し、変更後は同じセッションで使える（AC-03・04）", async () => {
    const username = "poc_school";
    await requireChange(username);
    const cookie = await logIn(username);
    expect(await me(cookie)).toEqual({
      status: 200, data: { access: "password_change_required", username, sessionExpiresAt: expect.any(String) },
    });
    expect(await openScreen(cookie, "/")).toBe("/login");
    expect(await openScreen(cookie, "/admin/users")).toBe("/login?returnTo=%2Fadmin%2Fusers");
    expect(await openScreen(cookie, "/me/security")).toBe("/login?returnTo=%2Fme%2Fsecurity");

    // 業務APIのルートをすべて読み込み、追加された API も漏れなく確認する。
    type Handler = (request: Request, context: unknown) => Promise<Response>;
    const routes = import.meta.glob<Record<string, Handler>>("../../src/app/api/v1/**/route.ts");
    // 設定用リンクのAPIは、ログイン中のセッションを使わないため対象外。
    const allowed = [
      "../../src/app/api/v1/me/route.ts", "../../src/app/api/v1/me/password/route.ts",
      "../../src/app/api/v1/password-setup/route.ts", "../../src/app/api/v1/password-setup/check/route.ts",
    ];
    const accepted: string[] = [];
    let refused = 0;
    for (const [file, load] of Object.entries(routes)) {
      if (allowed.includes(file)) continue;
      const route = await load();
      for (const method of ["GET", "POST", "PATCH"]) {
        const response = await route[method](new Request(origin + "/api/v1/any", {
          method,
          headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
          body: method === "GET" ? undefined : "{}",
        }), { params: Promise.resolve({}) });
        const code = (await response.json()).error?.code;
        if (response.status === 403 && code === "PASSWORD_CHANGE_REQUIRED") refused += 1;
        else if (response.status !== 405) accepted.push(`${method} ${file}: ${response.status} ${code}`);
      }
    }
    expect(accepted).toEqual([]);
    expect(refused).toBeGreaterThan(40);

    const newPassword = unguessable();
    expect((await change(cookie, { currentPassword: credentials[username], newPassword })).status).toBe(200);
    credentials[username] = newPassword;
    expect(await me(cookie)).toMatchObject({ status: 200, data: { access: "active", username } });
    expect(await openScreen(cookie, "/admin/users")).toBeNull();
  });

  it("ログアウトできる", async () => {
    await requireChange("poc_staff");
    const cookie = await logIn("poc_staff");
    const response = await authPost(new Request(origin + "/api/auth/sign-out", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie }, body: "{}",
    }));
    expect(response.status).toBe(200);
    expect((await me(cookie)).status).toBe(401);
  });

  it("停止中・発行未完了を優先し、変更も拒否する（AC-05）", async () => {
    await requireChange("poc_suspended");
    const suspended = await logIn("poc_suspended");
    const before = await snapshot("poc_suspended");
    expect((await me(suspended)).data).toStrictEqual({ access: "suspended", publicReason: expect.any(String) });
    expect(await change(suspended, { currentPassword: credentials.poc_suspended, newPassword: unguessable() }))
      .toMatchObject({ status: 403, body: { error: { code: "ACCOUNT_SUSPENDED" } } });
    expect(await snapshot("poc_suspended")).toEqual(before);

    const staff = await logIn("poc_staff");
    const id = await userIdOf("poc_staff");
    await target.client.query("UPDATE community_users SET provisioning_status = 'pending' WHERE user_id = $1", [id]);
    try {
      expect(await change(staff, { currentPassword: credentials.poc_staff, newPassword: unguessable() }))
        .toMatchObject({ status: 403, body: { error: { code: "ACCOUNT_NOT_READY" } } });
      expect((await me(staff)).status).toBe(403);
    } finally {
      await target.client.query("UPDATE community_users SET provisioning_status = 'ready' WHERE user_id = $1", [id]);
    }
  });
});

it("未ログインと別のオリジンからの変更を拒否する", async () => {
  expect((await change("", { currentPassword: "x".repeat(12), newPassword: unguessable() })).status).toBe(401);
  const response = await passwordPost(new Request(origin + "/api/v1/me/password", {
    method: "POST", headers: { Origin: "https://other.example", "Content-Type": "application/json" }, body: "{}",
  }), {});
  expect(response.status).toBe(403);
});

it("現在のパスワードの誤りと条件違反では何も変えず、理由を項目ごとに返す（AC-05・12）", async () => {
  const username = "poc_hidden";
  const cookie = await logIn(username);
  const before = await snapshot(username);
  const currentPassword = credentials[username];
  const cases: Array<[object, string]> = [
    [{ newPassword: unguessable() }, "currentPassword:required"],
    [{ currentPassword: "", newPassword: unguessable() }, "currentPassword:required"],
    [{ currentPassword: "wrong-password-value", newPassword: unguessable() }, "currentPassword:incorrect"],
    [{ currentPassword, newPassword: "a7-bq9-zk3x" }, "newPassword:too_short"],
    [{ currentPassword, newPassword: "a7-bq9-zk" + pair }, "newPassword:too_short"],
    [{ currentPassword, newPassword: "a7".repeat(63) + "x" + pair }, "newPassword:too_long"],
    [{ currentPassword, newPassword: "xx-ＰＯＣ_hidden-xx" }, "newPassword:contains_username"],
    [{ currentPassword, newPassword: "Ｐassword1234" }, "newPassword:too_common"],
    [{ currentPassword, newPassword: currentPassword }, "newPassword:same_as_current"],
    // 現在のパスワードを確認できるまで、「今と同じ」とは答えない。
    [{ currentPassword: "wrong-password-value", newPassword: currentPassword }, "currentPassword:incorrect"],
  ];
  for (const [body, expected] of cases) {
    const response = await change(cookie, body);
    expect(response.status).toBe(422);
    expect(fieldCodes(response)).toEqual([expected]);
  }
  expect((await change(cookie, { currentPassword, newPassword: unguessable(), extra: true })).status).toBe(422);
  expect(await snapshot(username)).toEqual(before);

  // プロフィール非表示中の本人は変更できる。
  const newPassword = unguessable();
  expect((await change(cookie, { currentPassword, newPassword })).status).toBe(200);
  credentials[username] = newPassword;
});

it("サロゲートペアを含むパスワードの下限と上限を、変更とログインで同じに数える（AC-12）", async () => {
  const username = "poc_a001";
  let cookie = await logIn(username);
  for (const newPassword of ["a7-bq9-zk3" + pair, "a7".repeat(63) + pair]) {
    expect([12, 128]).toContain(newPassword.length);
    expect((await change(cookie, { currentPassword: credentials[username], newPassword })).status).toBe(200);
    credentials[username] = newPassword;
    cookie = await logIn(username);
  }
  for (const password of ["a7-bq9-zk" + pair, "a7".repeat(63) + "x" + pair]) {
    expect([11, 129]).toContain(password.length);
    expect(await signIn(username, password)).toMatchObject({ status: 400, body: { code: "AUTH_REQUEST_FAILED" } });
  }
});

describe("ログインIDごとの失敗回数", () => {
  const { window, max } = loginAttemptLimit;

  it("送信元を変えても引き継ぎ、発行の有無で応答が変わらず、15分で解除する（AC-06・07）", async () => {
    expect({ window, max }).toEqual({ window: 900, max: 10 });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    try {
      for (let attempt = 0; attempt < max; attempt++) {
        const issued = await signIn("poc_s002", "wrong-password-value");
        const unknown = await signIn("no_such_user", "wrong-password-value");
        expect(issued).toEqual({ status: 401, body: { code: "INVALID_USERNAME_OR_PASSWORD" }, retryAfter: null, cookie: "" });
        expect(unknown).toEqual(issued);
      }
      vi.setSystemTime(Date.now() + 60_000);
      // 上限に達すると、正しいパスワードでも受け付けない。
      const issued = await signIn("poc_s002", credentials.poc_s002);
      const unknown = await signIn("no_such_user", "wrong-password-value");
      expect(issued).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" }, cookie: "" });
      expect(Number(issued.retryAfter)).toBeGreaterThan(window - 120);
      expect(Number(issued.retryAfter)).toBeLessThanOrEqual(window - 60);
      expect(unknown).toMatchObject({ status: 429, body: issued.body, cookie: "" });
      expect(Math.abs(Number(unknown.retryAfter) - Number(issued.retryAfter))).toBeLessThanOrEqual(1);
      // 別のログインIDは制限されない。
      expect((await signIn("poc_school", credentials.poc_school)).status).toBe(200);

      vi.setSystemTime(Date.now() + (window - 60) * 1000);
      expect((await signIn("poc_s002", credentials.poc_s002)).status).toBe(200);
      expect((await signIn("no_such_user", "wrong-password-value")).status).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  });

  it("同時に送っても上限を超えて照合せず、成功したら数え直す", async () => {
    const username = "poc_s_mgr";
    for (let attempt = 1; attempt < max; attempt++) expect((await signIn(username, "wrong-password-value")).status).toBe(401);
    expect((await signIn(username, credentials[username])).status).toBe(200);

    const results = await Promise.all(Array.from({ length: max + 4 }, () => signIn(username, "wrong-password-value")));
    expect(results.map(({ status }) => status).sort()).toEqual([...Array(max).fill(401), ...Array(4).fill(429)]);
  });

  it("変更時の現在のパスワードの確認も同じ回数に数え、条件違反は数えない", async () => {
    const username = "poc_a_mgr";
    const cookie = await logIn(username);
    const before = await snapshot(username);
    for (let attempt = 0; attempt < max; attempt++) {
      expect((await change(cookie, { currentPassword: "wrong-password-value", newPassword: "short" })).status).toBe(422);
    }
    for (let attempt = 0; attempt < max / 2; attempt++) {
      expect((await change(cookie, { currentPassword: "wrong-password-value", newPassword: unguessable() })).status).toBe(422);
      expect((await signIn(username, "wrong-password-value")).status).toBe(401);
    }
    const limited = await change(cookie, { currentPassword: credentials[username], newPassword: unguessable() });
    expect(limited).toMatchObject({ status: 429, body: { error: { code: "RATE_LIMITED" } } });
    expect(Number(limited.retryAfter)).toBeGreaterThan(0);
    // 回数制限は、新しいパスワードの条件より先に判定する。
    expect((await change(cookie, { currentPassword: credentials[username], newPassword: "short" })).status).toBe(429);
    expect((await signIn(username, credentials[username])).status).toBe(429);
    expect(await snapshot(username)).toEqual(before);
  });

  it("確保した1回分だけを戻し、時間窓が変わった後の失敗は減らさない", async () => {
    let now = Date.now();
    const username = "release_test";
    const attempts = () => loginAttempts(drizzle(pool), process.env.BETTER_AUTH_SECRET!, username, () => now);
    await attempts().reserve();
    const reserved = attempts();
    await reserved.reserve();
    expect(await failureCount(username)).toBe(2);
    await reserved.release();
    expect(await failureCount(username)).toBe(1);

    const stale = attempts();
    await stale.reserve();
    now += window * 1000;
    await attempts().reserve();
    await stale.release();
    expect(await failureCount(username)).toBe(1);
  });

  it("確保した後に記録が消えて作り直されたら、同じ時刻でも新しい記録の回数を減らさない", async () => {
    const now = Date.now();
    const username = "recreate_test";
    const attempts = () => loginAttempts(drizzle(pool), process.env.BETTER_AUTH_SECRET!, username, () => now);
    const stale = attempts();
    await stale.reserve();
    await attempts().clear();
    await attempts().reserve();
    await stale.release();
    expect(await failureCount(username)).toBe(1);
  });

  it("上限に達して拒否した試行は、確保した分を戻した後の失敗回数に含めない", async () => {
    const username = "rejected_test";
    const attempts = () => loginAttempts(drizzle(pool), process.env.BETTER_AUTH_SECRET!, username);
    for (let failure = 1; failure <= max - 2; failure++) expect(await attempts().reserve()).toBeNull();
    const [first, second] = [attempts(), attempts()];
    expect([await first.reserve(), await second.reserve()]).toEqual([null, null]);
    const rejected = attempts();
    for (let retry = 0; retry < 3; retry++) expect(await rejected.reserve()).toBeGreaterThan(0);
    // 拒否された試行は何も確保していないため、戻すものがない。
    await rejected.release();
    await first.release();
    expect(await failureCount(username)).toBe(max - 1);
    await second.release();
    await second.release();
    expect(await failureCount(username)).toBe(max - 2);
  });

  it("記録のキーに、入力されたログインIDを残さない", async () => {
    await signIn("typed_by_mistake", "wrong-password-value");
    const { rows } = await target.client.query<{ key: string }>("SELECT key FROM rate_limit WHERE key LIKE 'login-id:%'");
    expect(rows.length).toBeGreaterThan(0);
    for (const { key } of rows) expect(/^login-id:[A-Za-z0-9_-]{43}$/.test(key)).toBe(true);
  });
});

describe("再送と競合", () => {
  it("同じキー・同じ内容なら最初の結果を返し、違うパスワードなら409にする", async () => {
    const username = "poc_staff_mgr";
    const cookie = await logIn(username);
    const key = randomUUID();
    const body = { currentPassword: credentials[username], newPassword: unguessable() };
    const first = await change(cookie, body, key);
    expect(first.status).toBe(200);
    credentials[username] = body.newPassword;
    const after = await snapshot(username);

    const replayed = await change(cookie, body, key);
    expect(replayed).toMatchObject({ status: 200, body: { data: first.body.data, meta: { replayed: true } } });
    for (const different of [
      { ...body, newPassword: unguessable() }, { ...body, currentPassword: "wrong-password-value" },
    ]) {
      expect(await change(cookie, different, key)).toMatchObject({ status: 409, body: { error: { code: "IDEMPOTENCY_KEY_REUSED" } } });
    }
    expect(await snapshot(username)).toEqual(after);
    expect((await signIn(username, body.newPassword)).status).toBe(200);
  });

  it("成功した変更を再送しても、その後のログインの失敗回数を減らさない（AC-06）", async () => {
    const username = "poc_staff_mgr";
    const cookie = await logIn(username);
    const key = randomUUID();
    const body = { currentPassword: credentials[username], newPassword: unguessable() };
    expect((await change(cookie, body, key)).status).toBe(200);
    credentials[username] = body.newPassword;
    expect(await failureCount(username)).toBe(0);
    // 失敗がないときの再送は、記録を残さない。
    expect((await change(cookie, body, key)).body.meta.replayed).toBe(true);
    expect(await failureCount(username)).toBe(0);

    for (let failures = 1; failures < loginAttemptLimit.max; failures++) {
      expect((await signIn(username, "wrong-password-value")).status).toBe(401);
      expect((await change(cookie, body, key)).body.meta.replayed).toBe(true);
      expect(await failureCount(username)).toBe(failures);
    }
    expect((await signIn(username, "wrong-password-value")).status).toBe(401);
    expect((await signIn(username, credentials[username])).status).toBe(429);
    await target.client.query("DELETE FROM rate_limit");
  });

  it("再送の処理中に別のログインが429になっても、再送の後は実際の失敗回数に戻る（AC-06）", async () => {
    const username = "poc_staff_mgr";
    const cookie = await logIn(username);
    const key = randomUUID();
    const body = { currentPassword: credentials[username], newPassword: unguessable() };
    expect((await change(cookie, body, key)).status).toBe(200);
    credentials[username] = body.newPassword;
    const failures = loginAttemptLimit.max - 1;
    for (let attempt = 0; attempt < failures; attempt++) {
      expect((await signIn(username, "wrong-password-value")).status).toBe(401);
    }

    // 利用者の行をロックし、再送が1回分を確保した後で止まった状態にする。
    let replaying: ReturnType<typeof change>;
    await target.client.query("BEGIN");
    try {
      await target.client.query("SELECT 1 FROM community_users WHERE user_id = $1 FOR UPDATE", [await userIdOf(username)]);
      replaying = change(cookie, body, key);
      await waitForBlocked(1);
      expect((await signIn(username, credentials[username])).status).toBe(429);
    } finally {
      await target.client.query("COMMIT");
    }
    expect(await replaying).toMatchObject({ status: 200, body: { meta: { replayed: true } } });
    expect(await failureCount(username)).toBe(failures);
    expect((await signIn(username, credentials[username])).status).toBe(200);
  });

  it.each(["本人の変更", "再発行コマンド"])("旧パスワードの照合とセッションの発行の間に%sが確定したら、ログインさせない（AC-01〜03）", async (by) => {
    const username = "poc_staff_mgr";
    const oldPassword = credentials[username];
    const cookie = await logIn(username);
    const pause = await pauseInserts("session");
    let changed: Awaited<ReturnType<typeof snapshot>>;
    let pending: ReturnType<typeof signIn>;
    try {
      pending = signIn(username, oldPassword);
      await waitForBlocked(1);
      if (by === "本人の変更") {
        const newPassword = unguessable();
        expect((await change(cookie, { currentPassword: oldPassword, newPassword })).status).toBe(200);
        credentials[username] = newPassword;
      } else {
        const output = join(credentialsDir, "reissued.json");
        expectExit(runAccountTask("account:reset-password", ["--username", username, "--output", output, "--skip-password-change"], {
          DATABASE_URL_DIRECT: target.url.toString(), BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET!,
        }), 0);
        credentials[username] = JSON.parse(await readFile(output, "utf8")).password;
      }
      changed = await snapshot(username);
    } finally {
      await pause.dispose();
    }
    expect(await pending).toEqual({ status: 401, body: { code: "INVALID_USERNAME_OR_PASSWORD" }, retryAfter: null, cookie: "" });
    expect(await snapshot(username)).toEqual(changed);
    expect((await signIn(username, credentials[username])).status).toBe(200);
  });

  it("変更がほかのセッションを削除した後、確定する前に旧パスワードでログインしても、ログインさせない（AC-01〜03）", async () => {
    const username = "poc_staff_mgr";
    await requireChange(username);
    const oldPassword = credentials[username];
    const newPassword = unguessable();
    const cookie = await logIn(username);
    const pause = await pauseInserts("audit_logs");
    let changing: ReturnType<typeof change>;
    let pending: ReturnType<typeof signIn>;
    try {
      changing = change(cookie, { currentPassword: oldPassword, newPassword });
      await waitForBlocked(1);
      pending = signIn(username, oldPassword);
      // ログインは、変更が確定するまで結果を返さずに待つ。
      expect(await Promise.race([pending.then(() => "完了"), waitForBlocked(2).then(() => "待機", () => "時間切れ")])).toBe("待機");
    } finally {
      await pause.dispose();
    }
    expect((await changing).status).toBe(200);
    credentials[username] = newPassword;
    expect(await pending).toMatchObject({ status: 401, cookie: "" });
    expect((await snapshot(username)).sessions).toHaveLength(1);
    expect((await me(cookie)).data.access).toBe("active");
  });

  it("同時に送った同じ要求は1回だけ変更し、どちらも成功を返す", async () => {
    const username = "poc_staff_mgr";
    const cookie = await logIn(username);
    const before = await snapshot(username);
    const body = { currentPassword: credentials[username], newPassword: unguessable() };
    const key = randomUUID();
    const responses = await Promise.all([change(cookie, body, key), change(cookie, body, key)]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    credentials[username] = body.newPassword;
    expect(await snapshot(username)).toMatchObject({ audits: before.audits + 1, receipts: before.receipts + 1 });
  });

  it("照合の後に再発行でパスワードが変わっていたら409にし、上書きしない", async () => {
    const username = "poc_staff_mgr";
    const cookie = await logIn(username);
    const userId = await userIdOf(username);
    const reissued = unguessable();
    const hash = await hashPassword(reissued);
    // 利用者の行を先にロックし、変更が照合を終えてロックを待つ状態にしてから、再発行を確定する。
    await target.client.query("BEGIN");
    await target.client.query("SELECT 1 FROM community_users WHERE user_id = $1 FOR UPDATE", [userId]);
    const pending = change(cookie, { currentPassword: credentials[username], newPassword: unguessable() });
    try {
      await waitForBlocked(1);
      await target.client.query("UPDATE account SET password = $2 WHERE user_id = $1", [userId, hash]);
    } finally {
      await target.client.query("COMMIT");
    }
    expect(await pending).toMatchObject({ status: 409, body: { error: { code: "STATE_CONFLICT" } } });
    expect(await verifyPassword({ hash: (await snapshot(username)).password, password: reissued })).toBe(true);
    credentials[username] = reissued;
  });
});

describe("途中の失敗と記録", () => {
  it.each([
    ["セッションの削除", "session", "DELETE"],
    ["監査ログの記録", "audit_logs", "INSERT"],
    ["操作記録の保存", "operation_receipts", "INSERT"],
  ])("%sに失敗したら、パスワード・セッション・状態を変えず、秘密値をログに出さない（AC-08・09）", async (_label, table, operation) => {
    const username = "poc_staff";
    await requireChange(username);
    const cookie = await logIn(username);
    await logIn(username);
    const before = await snapshot(username);
    const newPassword = unguessable();
    await target.client.query(`
      CREATE FUNCTION fail_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END; $$;
      CREATE TRIGGER fail_change BEFORE ${operation} ON ${table} FOR EACH ROW EXECUTE FUNCTION fail_change();`);
    const lines: unknown[][] = [];
    const spies = (["error", "warn", "log", "info", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...values: unknown[]) => { lines.push(values); }));
    try {
      const response = await change(cookie, { currentPassword: credentials[username], newPassword });
      expect(response).toMatchObject({ status: 500, body: { error: { code: "INTERNAL_ERROR", fields: [] } } });
    } finally {
      for (const spy of spies) spy.mockRestore();
      await target.client.query(`DROP TRIGGER fail_change ON ${table}; DROP FUNCTION fail_change()`);
    }
    expect(await snapshot(username)).toEqual(before);
    const output = inspect(lines, { depth: null, showHidden: true });
    expect({ logged: lines.length, current: output.includes(credentials[username]), next: output.includes(newPassword) })
      .toEqual({ logged: 1, current: false, next: false });
  });

  it("操作記録・監査ログ・回数制限の記録に、パスワードとそのままの照合値を残さない（AC-09）", async () => {
    const username = "poc_staff";
    const cookie = await logIn(username);
    const currentPassword = credentials[username];
    const newPassword = unguessable();
    expect((await change(cookie, { currentPassword, newPassword })).status).toBe(200);
    credentials[username] = newPassword;
    const { rows } = await target.client.query<{ record: string }>(`
      SELECT row_to_json(r)::text AS record FROM operation_receipts r
      UNION ALL SELECT row_to_json(l)::text FROM audit_logs l
      UNION ALL SELECT row_to_json(k)::text FROM rate_limit k`);
    const { password: hash } = await snapshot(username);
    for (const secret of [currentPassword, newPassword, hash]) {
      expect(rows.some(({ record }) => record.includes(secret))).toBe(false);
    }
  });
});
