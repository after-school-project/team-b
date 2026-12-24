import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedDevelopmentData } from "../../scripts/development-seed";
import { migrateDatabase } from "../../scripts/lib/database-management";
import { GET as authGet, POST as authPost } from "../../src/app/api/auth/[...auth]/route";
import { GET as meGet } from "../../src/app/api/v1/me/route";
import { GET as passkeysGet } from "../../src/app/api/v1/me/passkeys/route";
import { POST as deletionPost } from "../../src/app/api/v1/me/passkeys/[passkeyId]/deletion/route";
import { POST as passwordPost } from "../../src/app/api/v1/me/password/route";
import { POST as batchResetPost } from "../../src/app/api/v1/admin/accounts/password-resets/route";
import { POST as resetPost } from "../../src/app/api/v1/admin/users/[userId]/password-reset/route";
import { loginAttemptLimit } from "../../src/auth/login-attempt-limit";
import { loginRateLimit } from "../../src/auth/login-rate-limit";
import { maxPasskeys } from "../../src/auth/passkey-rules";
import { expectExit, runAccountTask } from "./account-task";
import { SoftwareAuthenticator } from "./authenticator";
import { endPool, isolatedDatabase } from "./isolated-database";

vi.setConfig({ testTimeout: 30_000 });

const origin = "https://school.example";
const rpId = "school.example";
const paths = {
  registrationOptions: "/passkey/generate-register-options",
  registration: "/passkey/verify-registration",
  authenticationOptions: "/passkey/generate-authenticate-options",
  authentication: "/passkey/verify-authentication",
};
let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
let credentials: Record<string, string>;

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));
vi.mock("../../src/auth/login-rate-limit", () => ({ loginRateLimit: { window: 60, max: 10 } }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString() });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-passkey-test-"));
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

let nextIp = 1;
const newIp = () => `198.51.${Math.floor(nextIp / 250)}.${nextIp++ % 250 + 1}`;

type Sent = { status: number; body: unknown; headers: Headers; cookies: Record<string, string> };

/** 認証APIへの要求。応答の `Set-Cookie` は、次の要求に付ける `名前=値` の形で返す。 */
async function send(path: string, {
  body, cookies = [], ip = newIp(), method = body === undefined ? "GET" : "POST", requestOrigin = origin,
}: { body?: object; cookies?: string[]; ip?: string; method?: string; requestOrigin?: string } = {}): Promise<Sent> {
  const headers = new Headers({ Origin: requestOrigin, "X-Forwarded-For": ip, "Content-Type": "application/json" });
  if (cookies.length) headers.set("Cookie", cookies.filter(Boolean).join("; "));
  const response = await (method === "GET" ? authGet : authPost)(new Request(origin + "/api/auth" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }));
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const cookiePairs = response.headers.getSetCookie().map((value) => value.split(";", 1)[0]);
  return {
    status: response.status, body: await response.json(), headers: response.headers,
    cookies: Object.fromEntries(cookiePairs.map((pair) => [
      pair.includes("session_token") ? "session" : pair.includes("passkey") ? "challenge" : pair, pair,
    ])),
  };
}

async function logIn(username: string): Promise<string> {
  const { status, cookies } = await send("/sign-in/username", { body: { username, password: credentials[username] } });
  expect(status).toBe(200);
  return cookies.session;
}

async function registrationOptions(session: string) {
  const sent = await send(paths.registrationOptions, { cookies: [session] });
  return { ...sent, challenge: (sent.body as { challenge?: string }).challenge ?? "" };
}

type Overrides = { origin?: string; userVerified?: boolean; challenge?: string };

async function register(session: string, name = "自分のスマートフォン", authenticator = new SoftwareAuthenticator(), overrides: Overrides = {}) {
  const options = await registrationOptions(session);
  expect(options.status).toBe(200);
  const result = await send(paths.registration, {
    cookies: [session, options.cookies.challenge],
    body: { name, response: authenticator.register({ origin, rpId, challenge: options.challenge, ...overrides }) },
  });
  return { ...result, authenticator, options };
}

async function authenticationOptions() {
  const sent = await send(paths.authenticationOptions);
  expect(sent.status).toBe(200);
  return { challenge: (sent.body as { challenge: string }).challenge, cookie: sent.cookies.challenge };
}

async function signInWith(authenticator: SoftwareAuthenticator, overrides: Overrides = {}) {
  const { challenge, cookie } = await authenticationOptions();
  return send(paths.authentication, {
    cookies: [cookie], body: { response: authenticator.authenticate({ origin, rpId, challenge, ...overrides }) },
  });
}

async function userIdOf(username: string) {
  return (await target.client.query<{ id: string }>('SELECT id FROM "user" WHERE username = $1', [username])).rows[0].id;
}

async function passkeysOf(userId: string) {
  return (await target.client.query<{ id: string; name: string }>(
    "SELECT id, name FROM passkey WHERE user_id = $1 ORDER BY created_at, id", [userId])).rows;
}

async function auditCount(userId: string, action: string) {
  return (await target.client.query("SELECT 1 FROM audit_logs WHERE target_id = $1 AND action_type = $2", [userId, action])).rowCount;
}

/** ログインからの経過時間を変える。 */
async function ageSessions(userId: string, interval: string) {
  await target.client.query("UPDATE session SET created_at = created_at - $2::interval WHERE user_id = $1", [userId, interval]);
}

/** 更新の途中で例外にするトリガーを付けて実行する。 */
async function withFailingInsert<T>(table: string, run: () => Promise<T>): Promise<T> {
  await target.client.query(`CREATE FUNCTION fail_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated'; END $$;
    CREATE TRIGGER fail_insert BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION fail_insert()`);
  try {
    return await run();
  } finally {
    await target.client.query(`DROP TRIGGER fail_insert ON ${table}; DROP FUNCTION fail_insert()`);
  }
}

/** 業務APIへの要求。`body` があれば更新として送る。 */
function apiRequest(path: string, session: string, body?: object, key: string = randomUUID()) {
  return new Request(origin + "/api/v1" + path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    headers: {
      Origin: origin, ...(session && { Cookie: session }),
      ...(body && { "Content-Type": "application/json", "Idempotency-Key": key }),
    },
  });
}

async function read(response: Response) {
  const body = await response.json();
  return {
    status: response.status, data: body.data, code: body.error?.code as string | undefined,
    fields: body.error?.fields as { path: string; code: string }[] | undefined, replayed: body.meta?.replayed as boolean | undefined,
  };
}

const settings = async (session: string) => read(await passkeysGet(apiRequest("/me/passkeys", session), {}));
const me = async (session: string) => read(await meGet(apiRequest("/me", session), {}));
const remove = async (session: string, passkeyId: string, key?: string, body: object = { confirmed: true }) => read(
  await deletionPost(apiRequest(`/me/passkeys/${passkeyId}/deletion`, session, body, key), { params: Promise.resolve({ passkeyId }) }),
);
const changePassword = async (session: string, body: object, key?: string) =>
  read(await passwordPost(apiRequest("/me/password", session, body, key), {}));
const unguessable = () => "kaze-" + randomBytes(12).toString("hex");

async function resetByAdmin(username: string) {
  const userId = await userIdOf(username);
  const { rows: [{ version }] } = await target.client.query<{ version: number }>(
    "SELECT version FROM community_users WHERE user_id = $1", [userId]);
  return read(await resetPost(apiRequest(`/admin/users/${userId}/password-reset`, await logIn("poc_school"), {
    expectedVersion: version, confirmed: true,
  }), { params: Promise.resolve({ userId }) }));
}

/** 本人の行を先にロックして `run` を待たせ、その間に `change` を確定させる。 */
async function whileWaiting<T>(userId: string, run: () => Promise<T>, change: string): Promise<T> {
  await target.client.query("BEGIN");
  try {
    await target.client.query("SELECT 1 FROM community_users WHERE user_id = $1 FOR UPDATE", [userId]);
    const pending = run();
    await vi.waitFor(async () => {
      const { rows: [{ waiting }] } = await target.admin.query<{ waiting: number }>(
        "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'", [target.url.pathname.slice(1)]);
      expect(waiting).toBeGreaterThan(0);
    }, { timeout: 1_800, interval: 20 });
    await target.client.query(change, [userId]);
    await target.client.query("COMMIT");
    return await pending;
  } catch (error) {
    await target.client.query("ROLLBACK");
    throw error;
  }
}

/** 実行中にサーバーログ（標準の出力先すべて）へ出た内容を集める。 */
async function withCapturedLog<T>(run: () => Promise<T>) {
  const lines: unknown[][] = [];
  const spies = (["error", "warn", "log", "info", "debug"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...values: unknown[]) => { lines.push(values); }));
  try {
    return { result: await run(), lines, output: inspect(lines, { depth: null, showHidden: true }) };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe("登録", () => {
  it("登録すると、ログインIDもパスワードも送らずにログインできる", async () => {
    const userId = await userIdOf("poc_s001");
    const { status, body, options, authenticator, cookies } = await register(await logIn("poc_s001"));
    expect(options.body).toEqual({
      rp: { id: rpId, name: "After School Project" },
      user: { id: expect.any(String), name: "poc_s001", displayName: "poc_s001" },
      challenge: expect.any(String), timeout: expect.any(Number), attestation: "none", excludeCredentials: [],
      pubKeyCredParams: expect.arrayContaining([{ type: "public-key", alg: -7 }]),
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
    });
    expect({ status, body, cookies }).toEqual({ status: 200, body: { id: (await passkeysOf(userId))[0].id }, cookies: {} });
    expect(await auditCount(userId, "passkey.registered")).toBe(1);

    const signedIn = await signInWith(authenticator);
    expect({ status: signedIn.status, body: signedIn.body }).toEqual({ status: 200, body: { user: { id: userId } } });
    const { rows: [session] } = await target.client.query<{ login_method: string; hours: number }>(`
      SELECT login_method, extract(epoch FROM expires_at - created_at)::float / 3600 AS hours
      FROM session WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [userId]);
    expect(session.login_method).toBe("passkey");
    expect(session.hours).toBeCloseTo(8, 2);
    // 使ったチャレンジは残らない。
    expect((await target.client.query("SELECT 1 FROM verification")).rowCount).toBe(0);
  });

  it.each([
    ["監査ログ", "audit_logs"],
    ["パスキー", "passkey"],
  ])("%sを保存できないと、登録も監査ログも残らない", async (_label, table) => {
    const userId = await userIdOf("poc_s002");
    const session = await logIn("poc_s002");
    const { result, output } = await withCapturedLog(() => withFailingInsert(table, () => register(session)));
    expect({ status: result.status, body: result.body }).toEqual({ status: 500, body: { code: "AUTH_REQUEST_FAILED" } });
    expect(await passkeysOf(userId)).toEqual([]);
    expect(await auditCount(userId, "passkey.registered")).toBe(0);
    expect(output).toContain("P0001");
    expect(output).not.toMatch(/simulated|insert into|params/i);
  });
});

describe("登録できる条件", () => {
  const refused = async (session: string, status: number, code: string) => {
    const options = await registrationOptions(session);
    expect({ status: options.status, body: options.body, cookies: options.cookies }).toEqual({ status, body: { code }, cookies: {} });
    const response = new SoftwareAuthenticator().register({ origin, rpId, challenge: "AAAA" });
    const verified = await send(paths.registration, { cookies: [session], body: { name: "端末", response } });
    expect({ status: verified.status, body: verified.body }).toEqual({ status, body: { code } });
  };

  it("未ログイン・停止中・発行未完了・パスワードの変更が必要な利用者は登録できない", async () => {
    await refused("", 401, "AUTH_REQUIRED");
    await refused(await logIn("poc_suspended"), 403, "ACCOUNT_SUSPENDED");
    const userId = await userIdOf("poc_staff");
    const session = await logIn("poc_staff");
    for (const [column, value, original, code] of [
      ["password_change_required", "true", "false", "PASSWORD_CHANGE_REQUIRED"],
      ["provisioning_status", "'pending'", "'ready'", "ACCOUNT_NOT_READY"],
    ]) {
      await target.client.query(`UPDATE community_users SET ${column} = ${value} WHERE user_id = $1`, [userId]);
      await refused(session, 403, code);
      await target.client.query(`UPDATE community_users SET ${column} = ${original} WHERE user_id = $1`, [userId]);
    }
    expect((await register(session)).status).toBe(200);
  });

  it("プロフィール非表示中の本人は登録できる", async () => {
    expect((await register(await logIn("poc_hidden"))).status).toBe(200);
  });

  it("ログインから10分を過ぎると、設定の取得も、取得済みのチャレンジでの登録もできない", async () => {
    const userId = await userIdOf("poc_a001");
    const session = await logIn("poc_a001");
    await ageSessions(userId, "9 minutes 50 seconds");
    const options = await registrationOptions(session);
    expect(options.status).toBe(200);
    await ageSessions(userId, "10 seconds");
    const response = new SoftwareAuthenticator().register({ origin, rpId, challenge: options.challenge });
    const late = await send(paths.registration, { cookies: [session, options.cookies.challenge], body: { name: "端末", response } });
    expect({ status: late.status, body: late.body }).toEqual({ status: 403, body: { code: "RECENT_LOGIN_REQUIRED" } });
    await refused(session, 403, "RECENT_LOGIN_REQUIRED");
    expect(await passkeysOf(userId)).toEqual([]);
    // ログインし直すと登録できる。
    expect((await register(await logIn("poc_a001"))).status).toBe(200);
  });

  it("並行して登録しても10件を超えず、削除すると再び登録できる", async () => {
    const userId = await userIdOf("poc_s_mgr");
    await target.client.query(`INSERT INTO passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, created_at)
      SELECT 'filled' || n, '端末' || n, 'x', $1, 'filled' || n, 0, 'singleDevice', false, now() FROM generate_series(1, $2::int) n`,
    [userId, maxPasskeys - 1]);
    const sessions = [await logIn("poc_s_mgr"), await logIn("poc_s_mgr")];
    const results = await Promise.all(sessions.map((session) => registrationOptions(session)));
    const verified = await Promise.all(results.map(({ challenge, cookies }, index) => send(paths.registration, {
      cookies: [sessions[index], cookies.challenge],
      body: { name: "端末", response: new SoftwareAuthenticator().register({ origin, rpId, challenge }) },
    })));
    expect(verified.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(verified.find(({ status }) => status === 409)!.body).toEqual({ code: "PASSKEY_LIMIT_REACHED" });
    expect(await passkeysOf(userId)).toHaveLength(maxPasskeys);
    expect(await auditCount(userId, "passkey.registered")).toBe(1);
    await refused(sessions[0], 409, "PASSKEY_LIMIT_REACHED");
    expect((await settings(sessions[0])).data.canRegister).toBe(false);
    expect((await remove(sessions[0], "filled1")).status).toBe(200);
    expect((await register(sessions[0])).status).toBe(200);
  });

  it("名前の前後の空白を除いて保存し、条件に合わない名前と余分な入力を拒否する", async () => {
    const userId = await userIdOf("poc_staff_mgr");
    const session = await logIn("poc_staff_mgr");
    const longest = "𠮷".repeat(50);
    expect((await register(session, `  ${longest} `)).status).toBe(200);
    expect((await passkeysOf(userId)).map(({ name }) => name)).toEqual([longest]);

    const { challenge, cookies } = await registrationOptions(session);
    const response = new SoftwareAuthenticator().register({ origin, rpId, challenge });
    for (const body of [
      { name: "", response }, { name: "   ", response }, { name: "あ".repeat(51), response }, { name: "1行目\n2行目", response },
      { response }, { name: "端末" }, { name: "端末", response: { ...response, id: "不正" } },
      { name: "端末", response, createSession: true }, { name: "端末", response, userId: "x" },
    ]) {
      const result = await send(paths.registration, { cookies: [session, cookies.challenge], body });
      expect({ status: result.status, body: result.body, cookies: result.cookies })
        .toEqual({ status: 400, body: { code: "PASSKEY_REGISTRATION_FAILED" }, cookies: {} });
    }
    for (const query of ["?context=x", "?authenticatorAttachment=platform", "?name=a&other=b"]) {
      expect((await send(paths.registrationOptions + query, { cookies: [session] })).status).toBe(400);
    }
    // 公式クライアントが付ける名前は、端末に示す利用者名に使わない。
    const named = await send(paths.registrationOptions + "?name=attacker", { cookies: [session] });
    expect((named.body as { user: object }).user).toMatchObject({ name: "poc_staff_mgr", displayName: "poc_staff_mgr" });
    expect(await passkeysOf(userId)).toHaveLength(1);
  });

  it("登録済みの識別子は、本人でも他人でも登録できない", async () => {
    const [session, other] = [await logIn("poc_a_mgr"), await logIn("poc_hidden")];
    const { authenticator, status } = await register(session);
    expect(status).toBe(200);
    expect((await registrationOptions(session)).body).toMatchObject({
      excludeCredentials: [{ id: authenticator.id, type: "public-key", transports: ["internal", "hybrid"] }],
    });
    for (const cookie of [session, other]) {
      const result = await register(cookie, "端末", authenticator);
      expect({ status: result.status, body: result.body }).toEqual({ status: 400, body: { code: "PASSKEY_REGISTRATION_FAILED" } });
    }
    expect(await passkeysOf(await userIdOf("poc_a_mgr"))).toHaveLength(1);
  });

  it.each([
    ["別のオリジン", { origin: "https://evil.example" }],
    ["本人確認なし", { userVerified: false }],
    ["違うチャレンジ", { challenge: "d3Jvbmc" }],
  ])("%sの応答では登録できない", async (_label, overrides) => {
    const session = await logIn("poc_s002");
    const { result, lines } = await withCapturedLog(() => register(session, "端末", undefined, overrides));
    expect({ status: result.status, body: result.body }).toEqual({ status: 400, body: { code: "PASSKEY_REGISTRATION_FAILED" } });
    expect(await passkeysOf(await userIdOf("poc_s002"))).toEqual([]);
    expect(lines).toEqual([]);
  });

  it("使用済み・期限切れ・ほかの利用者のチャレンジでは登録できない", async () => {
    const session = await logIn("poc_s002");
    const attempt = async (challenge: string, cookie: string, by = session) => {
      const response = new SoftwareAuthenticator().register({ origin, rpId, challenge });
      const { status, body } = await send(paths.registration, { cookies: [by, cookie], body: { name: "端末", response } });
      return { status, body };
    };
    const failed = { status: 400, body: { code: "PASSKEY_REGISTRATION_FAILED" } };

    const used = await register(session);
    expect(used.status).toBe(200);
    expect(await attempt(used.options.challenge, used.options.cookies.challenge)).toEqual(failed);

    const expired = await registrationOptions(session);
    await target.client.query("UPDATE verification SET expires_at = expires_at - interval '5 minutes'");
    expect(await attempt(expired.challenge, expired.cookies.challenge)).toEqual(failed);

    const other = await registrationOptions(session);
    expect(await attempt(other.challenge, other.cookies.challenge, await logIn("poc_hidden"))).toEqual(failed);

    const login = await authenticationOptions();
    expect(await attempt(login.challenge, login.cookie)).toEqual(failed);
    expect(await passkeysOf(await userIdOf("poc_s002"))).toHaveLength(1);
  });

  it.each([
    ["再発行などでセッションが消える", "DELETE FROM session WHERE user_id = $1", 401, "AUTH_REQUIRED"],
    ["停止される", "UPDATE community_users SET account_status = 'suspended' WHERE user_id = $1", 403, "ACCOUNT_SUSPENDED"],
  ])("確認した後に%sと、登録は残らない", async (_label, change, status, code) => {
    const userId = await userIdOf("poc_a001");
    const before = await passkeysOf(userId);
    const session = await logIn("poc_a001");
    const { challenge, cookies } = await registrationOptions(session);
    const response = new SoftwareAuthenticator().register({ origin, rpId, challenge });
    const result = await whileWaiting(userId, () => send(paths.registration, {
      cookies: [session, cookies.challenge], body: { name: "端末", response },
    }), change);
    await target.client.query("UPDATE community_users SET account_status = 'active' WHERE user_id = $1", [userId]);
    expect({ status: result.status, body: result.body }).toEqual({ status, body: { code } });
    expect(await passkeysOf(userId)).toEqual(before);
  });
});

describe("ログイン", () => {
  const failed = { status: 401, body: { code: "PASSKEY_AUTHENTICATION_FAILED" }, cookies: {} };
  const outcome = ({ status, body, cookies }: Sent) => ({ status, body, cookies });

  it("ログインの設定は、だれのパスキーも示さず、本人確認を必須にする", async () => {
    const session = await logIn("poc_s001");
    for (const cookies of [[], [session]]) {
      const { status, body } = await send(paths.authenticationOptions, { cookies });
      expect({ status, body }).toEqual({
        status: 200, body: { challenge: expect.any(String), timeout: expect.any(Number), rpId, userVerification: "required" },
      });
    }
  });

  it("停止中・発行未完了でもログインでき、パスワードと同じ案内になる", async () => {
    const userId = await userIdOf("poc_s001");
    const { authenticator } = await register(await logIn("poc_s001"));
    for (const [column, value, original] of [
      ["account_status", "'suspended'", "'active'"], ["provisioning_status", "'pending'", "'ready'"],
    ]) {
      await target.client.query(`UPDATE community_users SET ${column} = ${value} WHERE user_id = $1`, [userId]);
      if (column === "account_status") {
        await target.client.query(`INSERT INTO account_restrictions (user_id, actor_id, action, public_reason, internal_reason)
          VALUES ($1, $2, 'suspend', '本人向けの理由', '内部の理由')`, [userId, await userIdOf("poc_school")]);
      }
      const byPasskey = await signInWith(authenticator);
      expect(byPasskey.status).toBe(200);
      const shown = await me(byPasskey.cookies.session);
      expect(shown).toEqual(await me(await logIn("poc_s001")));
      if (column === "account_status") expect(shown.data).toEqual({ access: "suspended", publicReason: "本人向けの理由" });
      else expect(shown).toMatchObject({ status: 403, code: "ACCOUNT_NOT_READY" });
      await target.client.query(`UPDATE community_users SET ${column} = ${original} WHERE user_id = $1`, [userId]);
    }
    const active = await signInWith(authenticator);
    expect((await me(active.cookies.session)).data).toMatchObject({ access: "active", username: "poc_s001" });
  });

  it("未登録・検証の失敗・本人確認なし・別のオリジンを、区別しない同じ応答で拒否する", async () => {
    const { authenticator } = await register(await logIn("poc_s001"));
    const sessions = async () => (await target.client.query("SELECT 1 FROM session")).rowCount;
    const before = await sessions();
    const { result: results, lines } = await withCapturedLog(async () => [
      await signInWith(new SoftwareAuthenticator()),
      await signInWith(authenticator, { origin: "https://evil.example" }),
      await signInWith(authenticator, { userVerified: false }),
      await signInWith(authenticator, { challenge: "d3Jvbmc" }),
      await (async () => {
        const { challenge, cookie } = await authenticationOptions();
        const response = authenticator.authenticate({ origin, rpId, challenge });
        const other = new SoftwareAuthenticator().authenticate({ origin, rpId, challenge });
        return send(paths.authentication, {
          cookies: [cookie], body: { response: { ...response, response: { ...response.response, signature: other.response.signature } } },
        });
      })(),
      await send(paths.authentication, { body: { response: authenticator.authenticate({ origin, rpId, challenge: "AAAA" }) } }),
      await send(paths.authentication, { body: { response: {} } }),
      await send(paths.authentication, { body: { response: authenticator.authenticate({ origin, rpId, challenge: "AAAA" }), extra: true } }),
    ]);
    for (const result of results) expect(outcome(result)).toEqual(failed);
    expect(await sessions()).toBe(before);
    expect(lines).toEqual([]);
    expect((await signInWith(authenticator)).status).toBe(200);
  });

  it("チャレンジは1回だけ、5分以内だけ使える", async () => {
    const { authenticator, options: registration } = await register(await logIn("poc_s001"));
    const { challenge, cookie } = await authenticationOptions();
    const { rows: [{ seconds }] } = await target.client.query<{ seconds: number }>(
      "SELECT extract(epoch FROM expires_at - created_at)::float AS seconds FROM verification ORDER BY created_at DESC LIMIT 1");
    expect(seconds).toBeCloseTo(300, 0);
    const attempt = (body: object) => send(paths.authentication, { cookies: [cookie], body });
    const first = { response: authenticator.authenticate({ origin, rpId, challenge }) };
    expect((await attempt(first)).status).toBe(200);
    expect(outcome(await attempt(first))).toEqual(failed);
    expect(outcome(await attempt({ response: authenticator.authenticate({ origin, rpId, challenge }) }))).toEqual(failed);

    // 同時に送っても、成功するのは1つだけ。
    const shared = await authenticationOptions();
    const response = authenticator.authenticate({ origin, rpId, challenge: shared.challenge });
    const both = await Promise.all([1, 2].map(() => send(paths.authentication, { cookies: [shared.cookie], body: { response } })));
    expect(both.map(({ status }) => status).sort()).toEqual([200, 401]);

    const expired = await authenticationOptions();
    await target.client.query("UPDATE verification SET expires_at = expires_at - interval '5 minutes'");
    expect(outcome(await send(paths.authentication, {
      cookies: [expired.cookie], body: { response: authenticator.authenticate({ origin, rpId, challenge: expired.challenge }) },
    }))).toEqual(failed);
    // 登録用のチャレンジは、ログインには使えない。
    expect(outcome(await send(paths.authentication, {
      cookies: [registration.cookies.challenge],
      body: { response: authenticator.authenticate({ origin, rpId, challenge: registration.challenge }) },
    }))).toEqual(failed);
  });

  it("使われずに期限の切れたチャレンジを、次のチャレンジを作るときに消す", async () => {
    await target.client.query("DELETE FROM verification");
    await authenticationOptions();
    await target.client.query("UPDATE verification SET expires_at = expires_at - interval '5 minutes'");
    const { challenge } = await authenticationOptions();
    const { rows } = await target.client.query<{ value: string }>("SELECT value FROM verification");
    expect(rows.map(({ value }) => JSON.parse(value).expectedChallenge)).toEqual([challenge]);
  });

  it("ログインIDごとの失敗回数では止まらず、送信元ごとの制限はパスワードと同じ値で適用する", async () => {
    const { authenticator } = await register(await logIn("poc_a001"));
    for (let index = 0; index < loginAttemptLimit.max; index++) {
      await send("/sign-in/username", { body: { username: "poc_a001", password: "wrong-password-123" } });
    }
    expect((await send("/sign-in/username", { body: { username: "poc_a001", password: credentials.poc_a001 } })).status).toBe(429);
    expect((await signInWith(authenticator)).status).toBe(200);
    await target.client.query("DELETE FROM rate_limit");

    // 設定の取得だけが先に制限されると、端末で本人確認を始められない。2つの経路は別々に数える。
    const ip = "203.0.113.77";
    for (const [path, body, status] of [
      [paths.authenticationOptions, undefined, 200], [paths.authentication, { response: {} }, 401],
    ] as const) {
      for (let index = 0; index < loginRateLimit.max; index++) expect((await send(path, { ip, body })).status).toBe(status);
      const limited = await send(path, { ip, body });
      expect({ status: limited.status, body: limited.body }).toEqual({ status: 429, body: { code: "RATE_LIMITED" } });
      // 既定の制限（10秒）ではなく、ログインの制限（60秒）で数えている。
      expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(30);
    }
  });

  it("照合の後に再発行でパスキーが消えると、セッションを残さず拒否する", async () => {
    const userId = await userIdOf("poc_hidden");
    const { authenticator } = await register(await logIn("poc_hidden"));
    await target.client.query("BEGIN");
    await target.client.query("DELETE FROM passkey WHERE user_id = $1", [userId]);
    await target.client.query("DELETE FROM session WHERE user_id = $1", [userId]);
    const pending = signInWith(authenticator);
    await vi.waitFor(async () => {
      expect((await target.admin.query("SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'",
        [target.url.pathname.slice(1)])).rowCount).toBeGreaterThan(0);
    }, { timeout: 5_000, interval: 20 });
    await target.client.query("COMMIT");
    expect(outcome(await pending)).toEqual(failed);
    expect((await target.client.query("SELECT 1 FROM session WHERE user_id = $1", [userId])).rowCount).toBe(0);
  });

  it("照合中のDBエラーは本人の失敗と区別し、原因の種類だけをログに残す", async () => {
    const { authenticator } = await register(await logIn("poc_s001"));
    const { challenge, cookie } = await authenticationOptions();
    const response = authenticator.authenticate({ origin, rpId, challenge });
    await target.client.query(`CREATE FUNCTION fail_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated'; END $$;
      CREATE TRIGGER fail_update BEFORE UPDATE ON passkey FOR EACH ROW EXECUTE FUNCTION fail_update()`);
    try {
      const { result, output } = await withCapturedLog(() => send(paths.authentication, { cookies: [cookie], body: { response } }));
      expect(outcome(result)).toEqual({ status: 500, body: { code: "AUTH_REQUEST_FAILED" }, cookies: {} });
      expect(output).toContain("P0001");
      expect(output).not.toMatch(/simulated|update "|params/i);
      expect(output).not.toContain(authenticator.id);
    } finally {
      await target.client.query("DROP TRIGGER fail_update ON passkey; DROP FUNCTION fail_update()");
    }
  });
});

describe("一覧と削除", () => {
  it("本人のパスキーだけを返し、公開鍵と識別子を含めない", async () => {
    const userId = await userIdOf("poc_staff");
    await target.client.query("DELETE FROM passkey WHERE user_id = $1", [userId]);
    const session = await logIn("poc_staff");
    expect((await settings(session)).data).toEqual({
      passkeys: [], canRegister: true, currentPasswordRequired: true, recentLoginExpiresAt: expect.any(String),
    });
    await register(session, "1台目");
    await register(session, "2台目");
    const [first, second] = await passkeysOf(userId);
    const { status, data } = await settings(session);
    expect(status).toBe(200);
    expect(data.passkeys).toEqual([
      { id: first.id, name: "1台目", createdAt: expect.stringMatching(/Z$/) }, { id: second.id, name: "2台目", createdAt: expect.stringMatching(/Z$/) },
    ]);
    await ageSessions(userId, "10 minutes");
    expect((await settings(session)).data).toMatchObject({ canRegister: false, currentPasswordRequired: true, recentLoginExpiresAt: null });
  });

  it("未ログイン・停止中・パスワードの変更が必要な利用者は、一覧も削除も使えない", async () => {
    const userId = await userIdOf("poc_staff");
    const [{ id }] = await passkeysOf(userId);
    for (const run of [settings, (session: string) => remove(session, id)]) {
      expect(await run("")).toMatchObject({ status: 401, code: "AUTH_REQUIRED" });
      expect(await run(await logIn("poc_suspended"))).toMatchObject({ status: 403, code: "ACCOUNT_SUSPENDED" });
      const session = await logIn("poc_staff");
      await target.client.query("UPDATE community_users SET password_change_required = true WHERE user_id = $1", [userId]);
      expect(await run(session)).toMatchObject({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
      await target.client.query("UPDATE community_users SET password_change_required = false WHERE user_id = $1", [userId]);
    }
    expect((await passkeysOf(userId)).map((row) => row.id)).toContain(id);
  });

  it("削除したパスキーではログインできず、操作中のセッションは続く。他人のパスキーは404になる", async () => {
    const userId = await userIdOf("poc_staff");
    await target.client.query("DELETE FROM passkey WHERE user_id = $1", [userId]);
    const { authenticator, body } = await register(await logIn("poc_staff"));
    const { id } = body as { id: string };
    const { cookies: { session } } = await signInWith(authenticator);

    for (const other of ["poc_s001", "poc_school"]) {
      expect(await remove(await logIn(other), id)).toMatchObject({ status: 404, code: "NOT_FOUND" });
    }
    expect(await remove(session, "unknown")).toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect((await remove(session, id, undefined, {})).status).toBe(422);
    expect((await remove(session, id, undefined, { confirmed: true, userId })).status).toBe(422);
    expect(await passkeysOf(userId)).toHaveLength(1);

    const key = randomUUID();
    const deleted = await remove(session, id, key);
    expect(deleted).toMatchObject({ status: 200, data: { resource: { type: "passkey", id }, version: null, state: "deleted" } });
    expect(await remove(session, id, key)).toMatchObject({ status: 200, data: deleted.data, replayed: true });
    expect(await remove(session, id)).toMatchObject({ status: 404 });
    expect(await auditCount(userId, "passkey.deleted")).toBe(1);
    expect(await passkeysOf(userId)).toEqual([]);
    expect((await me(session)).status).toBe(200);
    expect(outcomeOf(await signInWith(authenticator))).toEqual({ status: 401, body: { code: "PASSKEY_AUTHENTICATION_FAILED" } });
    expect((await logIn("poc_staff")).length).toBeGreaterThan(0);
  });

  const outcomeOf = ({ status, body }: Sent) => ({ status, body });
});

describe("パスキーでログインした後のパスワードの変更", () => {
  async function passkeyLogin(username: string) {
    const { authenticator } = await register(await logIn(username));
    const { cookies: { session } } = await signInWith(authenticator);
    return { session, authenticator, userId: await userIdOf(username) };
  }

  it("10分以内は、失敗回数の制限中でも、現在のパスワードなしで変更できる", async () => {
    const { session, authenticator, userId } = await passkeyLogin("poc_a001");
    const other = await logIn("poc_a001");
    for (let index = 0; index < loginAttemptLimit.max; index++) {
      await send("/sign-in/username", { body: { username: "poc_a001", password: "wrong-password-123" } });
    }
    expect((await settings(session)).data.currentPasswordRequired).toBe(false);
    expect(await changePassword(session, { newPassword: "poc_a001-password" }))
      .toMatchObject({ status: 422, fields: [{ path: "newPassword", code: "contains_username" }] });
    expect(await changePassword(session, { newPassword: credentials.poc_a001 }))
      .toMatchObject({ status: 422, fields: [{ path: "newPassword", code: "same_as_current" }] });

    const [newPassword, key] = [unguessable(), randomUUID()];
    const changed = await changePassword(session, { newPassword }, key);
    expect(changed).toMatchObject({ status: 200, data: { state: "changed" } });
    credentials.poc_a001 = newPassword;
    // 操作中のセッションとパスキーは残り、ほかのセッションは失効する。制限も解け、新しいパスワードでログインできる。
    expect((await me(session)).status).toBe(200);
    expect((await me(other)).status).toBe(401);
    expect((await signInWith(authenticator)).status).toBe(200);
    await logIn("poc_a001");

    // 10分を過ぎても、同じ要求の再送には最初の結果を返す。違う内容は、再送キーの使い回しとして断る。
    await ageSessions(userId, "10 minutes");
    expect(await changePassword(session, { newPassword }, key)).toMatchObject({ status: 200, data: changed.data, replayed: true });
    expect(await changePassword(session, { newPassword: unguessable() }, key)).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await auditCount(userId, "account.password_changed")).toBe(1);
  });

  it("10分を過ぎたとき・パスワードでログインしたとき・記録のないセッションでは、現在のパスワードが必要", async () => {
    // 件数の上限のテストで10件に達している。
    await target.client.query("DELETE FROM passkey WHERE user_id = $1", [await userIdOf("poc_s_mgr")]);
    const { session, userId } = await passkeyLogin("poc_s_mgr");
    const required = { status: 422, fields: [{ path: "currentPassword", code: "required" }] };
    await ageSessions(userId, "10 minutes");
    expect((await settings(session)).data.currentPasswordRequired).toBe(true);
    expect(await changePassword(session, { newPassword: unguessable() })).toMatchObject(required);
    expect(await changePassword(await logIn("poc_s_mgr"), { newPassword: unguessable() })).toMatchObject(required);
    await target.client.query("UPDATE session SET login_method = NULL, created_at = now() AT TIME ZONE 'UTC' WHERE user_id = $1", [userId]);
    expect(await changePassword(session, { newPassword: unguessable() })).toMatchObject(required);
    // 現在のパスワードを付ければ、これまでどおり変更できる。
    const newPassword = unguessable();
    expect((await changePassword(session, { currentPassword: credentials.poc_s_mgr, newPassword })).status).toBe(200);
    credentials.poc_s_mgr = newPassword;
  });

  it("変更できなかったときは、何も変えず、ログインの失敗回数も残す", async () => {
    const username = "poc_staff_mgr";
    const { session, userId } = await passkeyLogin(username);
    const hash = async () => (await target.client.query("SELECT password FROM account WHERE user_id = $1", [userId])).rows;
    const before = await hash();
    await target.client.query("DELETE FROM rate_limit");
    for (let index = 0; index < loginAttemptLimit.max; index++) {
      await send("/sign-in/username", { body: { username, password: "wrong-password-123" } });
    }
    const expectUnchanged = async () => {
      expect(await hash()).toEqual(before);
      expect((await send("/sign-in/username", { body: { username, password: credentials[username] } })).status).toBe(429);
    };

    expect(await changePassword(session, { newPassword: credentials[username] }))
      .toMatchObject({ status: 422, fields: [{ path: "newPassword", code: "same_as_current" }] });
    await expectUnchanged();

    const { result } = await withCapturedLog(() =>
      withFailingInsert("audit_logs", () => changePassword(session, { newPassword: unguessable() })));
    expect(result.status).toBe(500);
    await expectUnchanged();

    // 確認した後に、再発行などでセッションが消えた。
    expect(await whileWaiting(userId, () => changePassword(session, { newPassword: unguessable() }), "DELETE FROM session WHERE user_id = $1"))
      .toMatchObject({ status: 409, code: "STATE_CONFLICT" });
    await expectUnchanged();
  });

  it("同時に送った同じ要求は1回だけ変更し、変更した後の失敗回数を再送で消さない", async () => {
    const username = "poc_staff";
    const { session, userId } = await passkeyLogin(username);
    await target.client.query("DELETE FROM rate_limit");
    const [newPassword, key] = [unguessable(), randomUUID()];
    const results = await Promise.all([1, 2].map(() => changePassword(session, { newPassword }, key)));
    expect(results.map(({ status }) => status)).toEqual([200, 200]);
    expect(await auditCount(userId, "account.password_changed")).toBe(1);
    credentials[username] = newPassword;

    for (let index = 0; index < loginAttemptLimit.max; index++) {
      await send("/sign-in/username", { body: { username, password: "wrong-password-123" } });
    }
    expect(await changePassword(session, { newPassword }, key)).toMatchObject({ status: 200, replayed: true });
    expect((await send("/sign-in/username", { body: { username, password: newPassword } })).status).toBe(429);
  });
});

describe("再発行", () => {
  const username = "poc_s002";

  async function expectUnusable(authenticator: SoftwareAuthenticator, other: SoftwareAuthenticator) {
    expect(await passkeysOf(await userIdOf(username))).toEqual([]);
    expect((await signInWith(authenticator)).status).toBe(401);
    // ほかの利用者のパスキーは変えない。
    expect((await signInWith(other)).status).toBe(200);
  }

  it("画面・一括・コマンドのどの再発行でも、対象者のパスキーがすべて使えなくなる", async () => {
    const userId = await userIdOf(username);
    const { authenticator: other } = await register(await logIn("poc_s001"));
    const registered = async () => {
      await register(await logIn(username));
      return (await register(await logIn(username))).authenticator;
    };
    const restore = async (hash: string) => {
      await target.client.query("UPDATE account SET password = $2 WHERE user_id = $1", [userId, hash]);
    };
    const { rows: [{ password: hash }] } = await target.client.query<{ password: string }>(
      "SELECT password FROM account WHERE user_id = $1", [userId]);

    let authenticator = await registered();
    expect((await resetByAdmin(username)).status).toBe(200);
    await expectUnusable(authenticator, other);

    await restore(hash);
    authenticator = await registered();
    const batchId = randomUUID();
    await target.client.query("UPDATE password_setup_links SET batch_id = $2, used_at = NULL WHERE user_id = $1", [userId, batchId]);
    expect(await read(await batchResetPost(apiRequest("/admin/accounts/password-resets", await logIn("poc_school"), {
      batchId, usernames: [username], confirmed: true,
    }), {}))).toMatchObject({ status: 200, data: { operation: { affectedCount: 1 } } });
    await expectUnusable(authenticator, other);

    await restore(hash);
    authenticator = await registered();
    expectExit(runAccountTask("account:reset-password", ["--username", username, "--output", join(credentialsDir, "reissued.json")], {
      DATABASE_URL_DIRECT: target.url.toString(), BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET!,
    }), 0);
    await expectUnusable(authenticator, other);
  }, 90_000);
});

describe("公開する経路と応答", () => {
  it.each([
    ["GET", "/passkey/list-user-passkeys"], ["POST", "/passkey/delete-passkey"], ["POST", "/passkey/update-passkey"],
    ["POST", paths.registrationOptions], ["GET", paths.registration],
    ["POST", paths.authenticationOptions], ["GET", paths.authentication],
  ])("公開していない %s %s を404にする", async (method, path) => {
    const { status, body } = await send(path, {
      method, cookies: [await logIn("poc_s001")], body: method === "POST" ? { id: "x", name: "x" } : undefined,
    });
    expect({ status, body }).toEqual({ status: 404, body: { code: "NOT_FOUND" } });
  });

  it.each([paths.registration, paths.authentication])("許可したオリジン以外からの %s を拒否する", async (path) => {
    const { status, body } = await send(path, { body: {}, requestOrigin: "https://evil.example" });
    expect({ status, body }).toEqual({ status: 403, body: { code: "ORIGIN_NOT_ALLOWED" } });
  });

  it("登録からログイン・一覧・削除までの応答とログに、セッショントークン・内部用のメール・公開鍵を含めない", async () => {
    const userId = await userIdOf("poc_school");
    const { rows: [{ email }] } = await target.client.query<{ email: string }>('SELECT email FROM "user" WHERE id = $1', [userId]);
    const { result: bodies, output } = await withCapturedLog(async () => {
      const session = await logIn("poc_school");
      const registered = await register(session);
      const { rows: [{ public_key: publicKey }] } = await target.client.query<{ public_key: string }>(
        "SELECT public_key FROM passkey WHERE user_id = $1", [userId]);
      const again = await registrationOptions(session);
      const signedIn = await signInWith(registered.authenticator);
      const listed = await settings(signedIn.cookies.session);
      const deleted = await remove(signedIn.cookies.session, (registered.body as { id: string }).id);
      const { rows } = await target.client.query<{ token: string }>("SELECT token FROM session WHERE user_id = $1", [userId]);
      return {
        text: JSON.stringify([registered.options.body, registered.body, again.body, signedIn.body, listed, deleted]),
        secrets: [email, publicKey, ...rows.map(({ token }) => token)],
      };
    });
    expect(bodies.secrets.length).toBeGreaterThanOrEqual(4);
    for (const secret of bodies.secrets) {
      expect(bodies.text.includes(secret)).toBe(false);
      expect(output.includes(secret)).toBe(false);
    }
    const { rows } = await target.client.query("SELECT * FROM audit_logs WHERE target_id = $1 AND action_type LIKE 'passkey.%' ORDER BY created_at", [userId]);
    expect(rows.map(({ action_type, actor_id, target_type, before_state, after_state, system_action }) =>
      ({ action_type, actor_id, target_type, before_state, after_state, system_action }))).toEqual(["passkey.registered", "passkey.deleted"].map((action_type) =>
      ({ action_type, actor_id: userId, target_type: "user", before_state: null, after_state: null, system_action: false })));
  });
});
