import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedDevelopmentData } from "../../scripts/development-seed";
import { migrateDatabase } from "../../scripts/lib/database-management";
import { POST as commentVisibilityRoute } from "../../src/app/api/v1/admin/channel-comments/[commentId]/visibility/route";
import { GET as revealRoute } from "../../src/app/api/v1/admin/channels/[channelId]/anonymous-writers/[alias]/route";
import { POST as channelVisibilityRoute } from "../../src/app/api/v1/admin/channels/[channelId]/visibility/route";
import { GET as caseActionsRoute } from "../../src/app/api/v1/admin/report-cases/[caseId]/actions/route";
import { GET as evidenceDetailRoute } from "../../src/app/api/v1/admin/report-cases/[caseId]/evidence/[evidenceId]/route";
import { GET as evidenceListRoute } from "../../src/app/api/v1/admin/report-cases/[caseId]/evidence/route";
import { POST as noteRoute } from "../../src/app/api/v1/admin/report-cases/[caseId]/notes/route";
import { GET as submissionsRoute } from "../../src/app/api/v1/admin/report-cases/[caseId]/reports/route";
import { GET as caseRoute } from "../../src/app/api/v1/admin/report-cases/[caseId]/route";
import { POST as deleteCommentRoute } from "../../src/app/api/v1/channel-comments/[commentId]/deletion/route";
import { GET as commentRoute } from "../../src/app/api/v1/channel-comments/[commentId]/route";
import { POST as aliasRoute } from "../../src/app/api/v1/channels/[channelId]/anonymous-alias/route";
import { GET as commentsRoute, POST as writeRoute } from "../../src/app/api/v1/channels/[channelId]/comments/route";
import { POST as deleteChannelRoute } from "../../src/app/api/v1/channels/[channelId]/deletion/route";
import { GET as channelRoute } from "../../src/app/api/v1/channels/[channelId]/route";
import { GET as listRoute, POST as createRoute } from "../../src/app/api/v1/channels/route";
import { GET as notificationTargetRoute } from "../../src/app/api/v1/notifications/[notificationId]/target/route";
import { GET as notificationsRoute } from "../../src/app/api/v1/notifications/route";
import { POST as reportRoute } from "../../src/app/api/v1/reports/route";
import { endPool, isolatedDatabase } from "./isolated-database";

/**
 * チャンネルのDB・API・認可（Issue #157 PR①、API設計書 19節「受入確認」）。
 * 一般利用者向けの応答に匿名の書き手が出ないこと、記号の確保、削除の確認、非表示の親とコメントの削除、
 * 匿名の書き手の確認、通報・通知・再送を確認する。
 */

const origin = "https://school.example";
const alice = "poc_s001";
const bob = "poc_s002";
const appManager = "poc_s_mgr";
const otherAppManager = "poc_a_mgr";
const school = "poc_school";
const hiddenProfile = "poc_hidden";
const reason = "利用者に公開できない内容を含むため";
const users = [alice, bob, appManager, otherAppManager, school, hiddenProfile];
const reportDetail = "通報の詳細（削除後はアプリ管理者に返さない）";
const internalNote = "対応メモ（削除後はアプリ管理者に返さない）";

let target: Awaited<ReturnType<typeof isolatedDatabase>>;
let pool: Pool;
let credentialsDir: string;
const ids = new Map<string, string>();
const names = new Map<string, string>();
const cookies = new Map<string, string>();

vi.mock("server-only", () => ({}));
vi.mock("../../src/db/client", () => ({ db: drizzle(pool) }));

beforeAll(async () => {
  target = await isolatedDatabase();
  await migrateDatabase(target.client);
  pool = new Pool({ connectionString: target.url.toString() });
  credentialsDir = await mkdtemp(join(tmpdir(), "team-b-channels-"));
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
  await seedDevelopmentData(drizzle(target.client), credentialsDir);
  const credentials: Record<string, string> = JSON.parse(await readFile(join(credentialsDir, "accounts.json"), "utf8"));
  const { POST: signIn } = await import("../../src/app/api/auth/[...auth]/route");
  for (const [index, username] of users.entries()) {
    const { rows } = await target.client.query<{ id: string; name: string }>(
      `SELECT u.id, r.display_name AS name FROM "user" u JOIN profiles p ON p.user_id = u.id
        JOIN profile_revisions r ON r.id = p.current_revision_id WHERE u.username = $1`, [username]);
    ids.set(username, rows[0].id);
    names.set(username, rows[0].name);
    const response = await signIn(new Request(origin + "/api/auth/sign-in/username", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": `203.0.113.${index + 1}` },
      body: JSON.stringify({ username, password: credentials[username] }),
    }));
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie()
      .find((value) => value.startsWith("__Secure-better-auth.session_token="))?.split(";", 1)[0];
    if (!cookie) throw new Error("テスト用セッションを発行できませんでした。");
    cookies.set(username, cookie);
  }
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await endPool(pool);
  if (credentialsDir) await rm(credentialsDir, { recursive: true, force: true });
  await target?.dispose();
});

type Body = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 応答の形は各テストで確認する。
  data?: any;
  error?: { code: string; fields?: { path: string; code: string }[] };
  meta?: { replayed?: boolean; page?: { totalCount: number; nextCursor?: string | null } };
};

function request(viewer: string, path: string, body?: object, key: string = randomUUID()) {
  const headers = new Headers({ Cookie: cookies.get(viewer)! });
  if (body === undefined) return new Request(origin + path, { headers });
  headers.set("Origin", origin);
  headers.set("Content-Type", "application/json");
  headers.set("Idempotency-Key", key);
  return new Request(origin + path, { method: "POST", headers, body: JSON.stringify(body) });
}

async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text) as Body, text };
}

const channelParams = (channelId: string) => ({ params: Promise.resolve({ channelId }) });
const commentParams = (commentId: string) => ({ params: Promise.resolve({ commentId }) });

const api = {
  list: async (viewer: string, query = "") => read(await listRoute(request(viewer, `/api/v1/channels${query}`), {} as never)),
  create: async (viewer: string, body: object, key?: string) =>
    read(await createRoute(request(viewer, "/api/v1/channels", body, key), {} as never)),
  get: async (viewer: string, id: string) => read(await channelRoute(request(viewer, `/api/v1/channels/${id}`), channelParams(id))),
  remove: async (viewer: string, id: string, expectedVersion: number) => read(await deleteChannelRoute(
    request(viewer, `/api/v1/channels/${id}/deletion`, { expectedVersion, confirmed: true }), channelParams(id))),
  comments: async (viewer: string, id: string, query = "") =>
    read(await commentsRoute(request(viewer, `/api/v1/channels/${id}/comments${query}`), channelParams(id))),
  write: async (viewer: string, id: string, body: object, key?: string) =>
    read(await writeRoute(request(viewer, `/api/v1/channels/${id}/comments`, body, key), channelParams(id))),
  comment: async (viewer: string, id: string) =>
    read(await commentRoute(request(viewer, `/api/v1/channel-comments/${id}`), commentParams(id))),
  removeComment: async (viewer: string, id: string, expectedVersion: number) => read(await deleteCommentRoute(
    request(viewer, `/api/v1/channel-comments/${id}/deletion`, { expectedVersion, confirmed: true }), commentParams(id))),
  reserve: async (viewer: string, id: string, key?: string) =>
    read(await aliasRoute(request(viewer, `/api/v1/channels/${id}/anonymous-alias`, {}, key), channelParams(id))),
  hideChannel: async (viewer: string, id: string, body: object) => read(await channelVisibilityRoute(
    request(viewer, `/api/v1/admin/channels/${id}/visibility`, body), channelParams(id))),
  hideComment: async (viewer: string, id: string, body: object) => read(await commentVisibilityRoute(
    request(viewer, `/api/v1/admin/channel-comments/${id}/visibility`, body), commentParams(id))),
  reveal: async (viewer: string, id: string, alias: string) => read(await revealRoute(
    request(viewer, `/api/v1/admin/channels/${id}/anonymous-writers/${alias}`),
    { params: Promise.resolve({ channelId: id, alias }) })),
  report: async (viewer: string, type: string, id: string) => read(await reportRoute(
    request(viewer, "/api/v1/reports", { target: { type, id }, reason: "harassment", detail: reportDetail, confirmed: true }),
    {} as never)),
};

const caseParams = (caseId: string) => ({ params: Promise.resolve({ caseId }) });
const casePath = (caseId: string, segment = "") => `/api/v1/admin/report-cases/${caseId}${segment}`;

const cases = {
  submissions: async (viewer: string, caseId: string) =>
    read(await submissionsRoute(request(viewer, casePath(caseId, "/reports")), caseParams(caseId))),
  actions: async (viewer: string, caseId: string) =>
    read(await caseActionsRoute(request(viewer, casePath(caseId, "/actions")), caseParams(caseId))),
  evidence: async (viewer: string, caseId: string) =>
    read(await evidenceListRoute(request(viewer, casePath(caseId, "/evidence")), caseParams(caseId))),
  evidenceDetail: async (viewer: string, caseId: string, evidenceId: string) => read(await evidenceDetailRoute(
    request(viewer, casePath(caseId, `/evidence/${evidenceId}`)), { params: Promise.resolve({ caseId, evidenceId }) })),
  note: async (viewer: string, caseId: string, expectedVersion: number) => read(await noteRoute(
    request(viewer, casePath(caseId, "/notes"), { expectedVersion, note: internalNote }), caseParams(caseId))),
};

type CaseState = { id: string; version: number; assigneeId: string | null; handoffPending: boolean };

/** 通報した対象の最新の案件。 */
async function caseOf(column: "channel_id" | "channel_comment_id", targetId: string): Promise<CaseState> {
  const { rows: [row] } = await target.client.query<CaseState>(`SELECT c.id, c.version, c.assignee_id AS "assigneeId",
      c.handoff_pending AS "handoffPending" FROM report_cases c JOIN report_targets t ON t.id = c.target_id
    WHERE t.${column} = $1 ORDER BY c.created_at DESC LIMIT 1`, [targetId]);
  return row;
}

/** 案件を対応中にして、指定した管理者を担当にする。 */
async function assignCase(caseId: string, username: string) {
  await target.client.query("UPDATE report_cases SET status = 'in_progress', assignee_id = $2 WHERE id = $1",
    [caseId, ids.get(username)]);
}

let sequence = 0;
async function newChannel(viewer = alice, anonymous = false) {
  sequence += 1;
  const created = await api.create(viewer, { name: `検証チャンネル${sequence}`, description: "説明", anonymous });
  expect(created.status, created.text).toBe(201);
  return created.body.data.resource.id as string;
}

async function newComment(viewer: string, channelId: string, anonymous = false, body = `コメント ${randomUUID()}`) {
  const written = await api.write(viewer, channelId, { body, anonymous });
  expect(written.status, written.text).toBe(201);
  return written.body.data.resource.id as string;
}

async function auditCount() {
  return (await target.client.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_logs")).rows[0].n;
}

describe("一覧と作成", () => {
  it("既定のチャンネル4件が公開中として並び、作成者・説明・件数を含めない", async () => {
    const list = await api.list(bob);
    expect(list.status).toBe(200);
    const builtin = list.body.data.items.filter((item: { builtin: boolean }) => item.builtin);
    expect(builtin.map((item: { name: string }) => item.name).sort()).toEqual(["就活情報", "記事共有", "資格関連", "雑談"].sort());
    expect(Object.keys(list.body.data.items[0]).sort()).toEqual(["builtin", "id", "lastActivityAt", "name"]);
  });

  it("30日を過ぎたチャンネルは非アクティブ側にだけ出て、件数も区分ごと", async () => {
    const channelId = await newChannel();
    await target.client.query(
      "UPDATE channels SET created_at = now() - interval '31 days', last_commented_at = now() - interval '31 days' WHERE id = $1",
      [channelId]);
    const active = await api.list(bob, "?activity=active&limit=50");
    const inactive = await api.list(bob, "?activity=inactive&limit=50");
    expect(active.body.data.items.map((item: { id: string }) => item.id)).not.toContain(channelId);
    expect(inactive.body.data.items.map((item: { id: string }) => item.id)).toContain(channelId);
    expect(inactive.body.meta?.page?.totalCount).toBe(inactive.body.data.items.length);
  });

  it("名前は全角・半角と大文字・小文字の違いだけなら重複として 422 duplicate", async () => {
    expect((await api.create(alice, { name: "Study Room", anonymous: false })).status).toBe(201);
    const duplicate = await api.create(bob, { name: "ｓｔｕｄｙ ｒｏｏｍ", anonymous: false });
    expect(duplicate.status).toBe(422);
    expect(duplicate.body.error?.fields).toEqual([expect.objectContaining({ path: "name", code: "duplicate" })]);
    expect((await api.create(bob, { name: "雑談", anonymous: false })).status).toBe(422);
  });

  it("入力の制限と、匿名・プロフィール非表示の拒否", async () => {
    expect((await api.create(alice, { name: "あ".repeat(21), anonymous: false })).status).toBe(422);
    expect((await api.create(alice, { name: "改行\nあり", anonymous: false })).status).toBe(422);
    expect((await api.create(alice, { name: "文字列の匿名", anonymous: "true" })).status).toBe(422);
    const forbidden = await api.create(school, { name: "学校の匿名", anonymous: true });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error?.code).toBe("FORBIDDEN");
    const { rows } = await target.client.query("SELECT 1 FROM channels WHERE name = '学校の匿名'");
    expect(rows).toHaveLength(0);
    expect((await api.create(school, { name: "学校の実名", anonymous: false })).status).toBe(201);
    const restricted = await api.create(hiddenProfile, { name: "非表示中の作成", anonymous: false });
    expect(restricted.body.error?.code).toBe("PROFILE_WRITE_RESTRICTED");
  });

  it("作成を同じキーで再送しても二重に作成しない", async () => {
    const key = randomUUID();
    const body = { name: "再送の検証", anonymous: false };
    const first = await api.create(alice, body, key);
    const second = await api.create(alice, body, key);
    expect(second.status).toBe(201);
    expect(second.body.meta?.replayed).toBe(true);
    expect(second.body.data.resource.id).toBe(first.body.data.resource.id);
  });
});

describe("匿名", () => {
  it("一般利用者向けの応答に匿名の書き手の利用者ID・表示名が含まれず、同じチャンネルで同じ記号", async () => {
    const channelId = await newChannel(alice, true);
    const first = await newComment(alice, channelId, true);
    const second = await newComment(alice, channelId, true);
    const view = await api.get(bob, channelId);
    const comments = await api.comments(bob, channelId);
    for (const response of [view, comments, await api.comment(bob, first)]) {
      expect(response.text).not.toContain(ids.get(alice));
      expect(response.text).not.toContain(names.get(alice));
    }
    expect(view.body.data.creator).toEqual({ anonymous: true, alias: expect.stringMatching(/^[0-9a-f]{4}$/), isSelf: false });
    const aliases = comments.body.data.items.filter((item: { id: string }) => [first, second].includes(item.id))
      .map((item: { writer: { alias: string } }) => item.writer.alias);
    expect(new Set([...aliases, view.body.data.creator.alias]).size).toBe(1);
    const own = await api.get(alice, channelId);
    expect(own.body.data.creator.isSelf).toBe(true);
    expect(own.body.data.myAlias).toBe(view.body.data.creator.alias);
    // 匿名の書き込みには、書き手を問わず通報の操作を出せる。
    expect(view.body.data.capabilities.canReport).toBe(true);
  });

  it("同じ人でも別のチャンネルでは別の記号", async () => {
    const first = await newChannel(bob);
    const second = await newChannel(bob);
    await newComment(alice, first, true);
    await newComment(alice, second, true);
    const { rows } = await target.client.query<{ alias: string }>(
      "SELECT alias FROM channel_aliases WHERE user_id = $1 AND channel_id = ANY($2)", [ids.get(alice), [first, second]]);
    expect(rows).toHaveLength(2);
    expect(rows[0].alias).not.toBe(rows[1].alias);
  });

  it("記号の確保：GETでは作らず、同じキー・新しいキーの再送でも200で記号は1つ。確保だけの記号は確認で404", async () => {
    const channelId = await newChannel(alice);
    expect((await api.get(bob, channelId)).body.data.myAlias).toBeNull();
    const count = async () => (await target.client.query(
      "SELECT 1 FROM channel_aliases WHERE channel_id = $1 AND user_id = $2", [channelId, ids.get(bob)])).rowCount;
    expect(await count()).toBe(0);
    const before = (await api.get(alice, channelId)).body.data.version;
    const key = randomUUID();
    const reserved = await api.reserve(bob, channelId, key);
    expect(reserved.status).toBe(200);
    expect(reserved.body.data).toMatchObject({ resource: { type: "channel_alias", id: channelId }, version: null, state: "reserved" });
    const replayed = await api.reserve(bob, channelId, key);
    expect(replayed.status).toBe(200);
    expect(replayed.body.meta?.replayed).toBe(true);
    expect((await api.reserve(bob, channelId)).status).toBe(200);
    expect(await count()).toBe(1);
    const alias = (await api.get(bob, channelId)).body.data.myAlias;
    expect(alias).toMatch(/^[0-9a-f]{4}$/);
    // 確保だけでは書き込み・last_commented_at・version は変わらない。
    expect((await api.get(alice, channelId)).body.data.version).toBe(before);
    expect((await api.reveal(school, channelId, alias)).status).toBe(404);
    await newComment(bob, channelId, true);
    expect((await api.comments(bob, channelId)).body.data.items[0].writer.alias).toBe(alias);
  });

  it("学校管理者は匿名での書き込み・記号の確保ができない", async () => {
    const channelId = await newChannel(alice);
    expect((await api.write(school, channelId, { body: "匿名", anonymous: true })).status).toBe(403);
    expect((await api.reserve(school, channelId)).status).toBe(403);
    expect((await target.client.query("SELECT 1 FROM channel_comments WHERE channel_id = $1", [channelId])).rowCount).toBe(0);
  });

  it("匿名の書き手の確認は学校管理者だけが取得でき、監査ログが増えない", async () => {
    const channelId = await newChannel(alice);
    const commentId = await newComment(bob, channelId, true);
    const alias = (await api.comment(alice, commentId)).body.data.writer.alias;
    expect((await api.reveal(appManager, channelId, alias)).status).toBe(403);
    expect((await api.reveal(alice, channelId, alias)).status).toBe(403);
    const audits = await auditCount();
    const revealed = await api.reveal(school, channelId, alias);
    expect(revealed.status).toBe(200);
    expect(revealed.body.data).toEqual({
      channelId, alias, userId: ids.get(bob), displayName: names.get(bob), baseRole: "student",
    });
    expect(await auditCount()).toBe(audits);
    expect((await api.comment(school, commentId)).body.data.capabilities.canRevealWriter).toBe(true);
    expect((await api.comment(appManager, commentId)).body.data.capabilities.canRevealWriter).toBe(false);
  });
});

describe("書き込みと削除", () => {
  it("書き込みは親チャンネルの version を増やし、確認の後に書き込まれたら削除は409", async () => {
    const channelId = await newChannel(alice);
    await newComment(alice, channelId);
    const view = await api.get(alice, channelId);
    expect(view.body.data.deletionImpact).toEqual({ otherWritersCommentCount: 0 });
    expect((await api.get(bob, channelId)).body.data.deletionImpact).toBeNull();
    await newComment(bob, channelId);
    const conflict = await api.remove(alice, channelId, view.body.data.version);
    expect(conflict.body.error?.code).toBe("VERSION_CONFLICT");
    const latest = await api.get(alice, channelId);
    expect(latest.body.data.deletionImpact).toEqual({ otherWritersCommentCount: 1 });
    expect((await api.remove(bob, channelId, latest.body.data.version)).status).toBe(404);
    const deleted = await api.remove(alice, channelId, latest.body.data.version);
    expect(deleted.status, deleted.text).toBe(200);
    const guide = await api.get(alice, channelId);
    expect(guide.body.data).toMatchObject({ publicationState: "deleted", name: null, creator: null, version: null });
    expect((await api.comments(alice, channelId)).status).toBe(404);
  });

  it("既定のチャンネルは削除できず、非表示・削除済みには書き込めない", async () => {
    const { rows: [builtin] } = await target.client.query<{ id: string; version: number }>(
      "SELECT id, version FROM channels WHERE builtin_code = 'chat'");
    expect((await api.remove(school, builtin.id, builtin.version)).status).toBe(404);
    expect((await api.hideChannel(school, builtin.id, { expectedVersion: builtin.version, visibility: "hidden", reason })).status)
      .toBe(404);
    const channelId = await newChannel(alice);
    const version = (await api.get(alice, channelId)).body.data.version;
    expect((await api.hideChannel(appManager, channelId, { expectedVersion: version, visibility: "hidden", reason })).status)
      .toBe(200);
    expect((await api.write(bob, channelId, { body: "書き込み", anonymous: false })).body.error?.code).toBe("STATE_CONFLICT");
  });

  it("本文の検証（空白のみ・501文字は422、CRLF は LF に正規化）", async () => {
    const channelId = await newChannel(alice);
    expect((await api.write(bob, channelId, { body: "  \n ", anonymous: false })).status).toBe(422);
    expect((await api.write(bob, channelId, { body: "あ".repeat(501), anonymous: false })).status).toBe(422);
    const commentId = await newComment(bob, channelId, false, "一行目\r\n二行目");
    expect((await api.comment(alice, commentId)).body.data.body).toBe("一行目\n二行目");
  });

  it("書き込みを同じキーで再送しても二重に作成しない", async () => {
    const channelId = await newChannel(alice);
    const key = randomUUID();
    const body = { body: "再送の検証", anonymous: false };
    await api.write(bob, channelId, body, key);
    const replayed = await api.write(bob, channelId, body, key);
    expect(replayed.body.meta?.replayed).toBe(true);
    expect((await target.client.query("SELECT 1 FROM channel_comments WHERE channel_id = $1", [channelId])).rowCount).toBe(1);
  });

  it("親チャンネルが非表示の間、作成者以外のコメントの本人削除は404、復元後は削除できる", async () => {
    const channelId = await newChannel(alice);
    const own = await newComment(alice, channelId);
    const others = await newComment(bob, channelId);
    const version = (await api.get(alice, channelId)).body.data.version;
    expect((await api.hideChannel(school, channelId, { expectedVersion: version, visibility: "hidden", reason })).status).toBe(200);
    // 一般利用者には状態案内だけ。作成者は中身を見られる。
    const guide = await api.get(bob, channelId);
    expect(guide.body.data).toMatchObject({ publicationState: "hidden", name: null, description: null, creator: null });
    expect((await api.comments(bob, channelId)).status).toBe(404);
    expect((await api.get(alice, channelId)).body.data.name).not.toBeNull();
    expect((await api.removeComment(bob, others, 1)).status).toBe(404);
    expect((await api.removeComment(alice, own, 1)).status).toBe(200);
    const hiddenVersion = (await api.get(school, channelId)).body.data.version;
    expect((await api.hideChannel(school, channelId, { expectedVersion: hiddenVersion, visibility: "public" })).status).toBe(200);
    expect((await api.removeComment(bob, others, 1)).status).toBe(200);
    const comments = await api.comments(bob, channelId);
    expect(comments.body.data.items.map((item: { publicationState: string; body: string | null }) => [item.publicationState, item.body]))
      .toEqual([["deleted", null], ["deleted", null]]);
  });
});

describe("管理者の非表示・通報・通知", () => {
  it("非表示は理由を必須とし、監査ログと書き手への channel_hidden 通知を作る（匿名でも実際の書き手へ）", async () => {
    const channelId = await newChannel(alice);
    const commentId = await newComment(bob, channelId, true);
    expect((await api.hideComment(appManager, commentId, { expectedVersion: 1, visibility: "hidden" })).status).toBe(422);
    const audits = await auditCount();
    const hidden = await api.hideComment(appManager, commentId, { expectedVersion: 1, visibility: "hidden", reason });
    expect(hidden.status, hidden.text).toBe(200);
    expect(await auditCount()).toBe(audits + 1);
    const notifications = await read(await notificationsRoute(request(bob, "/api/v1/notifications"), {} as never));
    const notice = notifications.body.data.items.find((item: { kind: string }) => item.kind === "channel_hidden");
    // 通知を開くと、CH-02 の対象のコメントへ移る。一覧の応答には、対象のIDを含めない。
    expect(notice).toMatchObject({ targetState: "available", message: expect.stringContaining(reason) });
    expect(notifications.text).not.toContain(channelId);
    const opened = await read(await notificationTargetRoute(request(bob, `/api/v1/notifications/${notice.id}/target`),
      { params: Promise.resolve({ notificationId: notice.id }) }));
    expect(opened.body.data).toEqual({ state: "available", path: `/channels/${channelId}?comment=${commentId}` });
    // 非表示のコメントは、一般利用者には本文を返さない。書き手本人は見られる。
    expect((await api.comment(alice, commentId)).body.data).toMatchObject({ publicationState: "hidden", body: null, writer: null });
    expect((await api.comment(bob, commentId)).body.data.body).not.toBeNull();
    expect((await api.hideComment(appManager, commentId, { expectedVersion: 2, visibility: "hidden", reason })).body.error?.code)
      .toBe("STATE_CONFLICT");
  });

  it("アプリ管理者が作成・書き込んだものは学校管理者だけが非表示にできる", async () => {
    const channelId = await newChannel(appManager);
    expect((await api.hideChannel(appManager, channelId, { expectedVersion: 1, visibility: "hidden", reason })).status).toBe(403);
    expect((await api.hideChannel(school, channelId, { expectedVersion: 1, visibility: "hidden", reason })).status).toBe(200);
  });

  it("チャンネルのコメントを通報でき、案件に匿名の記号と実際の書き手が示され、本人削除で証拠を保全する", async () => {
    const channelId = await newChannel(alice);
    const commentId = await newComment(bob, channelId, true, "通報される本文");
    expect((await api.report(bob, "channel_comment", commentId)).status).toBe(404);
    const reported = await api.report(alice, "channel_comment", commentId);
    expect(reported.status, reported.text).toBe(201);
    const { rows: [row] } = await target.client.query<{ id: string }>(`SELECT c.id FROM report_cases c
      JOIN report_targets t ON t.id = c.target_id WHERE t.channel_comment_id = $1`, [commentId]);
    const detail = await read(await caseRoute(request(school, `/api/v1/admin/report-cases/${row.id}`),
      { params: Promise.resolve({ caseId: row.id }) }));
    expect(detail.status, detail.text).toBe(200);
    expect(detail.body.data.target).toMatchObject({ type: "channel_comment", id: commentId });
    expect(detail.body.data.anonymousWriter).toMatchObject({
      alias: expect.stringMatching(/^[0-9a-f]{4}$/), author: expect.objectContaining({ userId: ids.get(bob) }),
    });
    expect((await api.removeComment(bob, commentId, 1)).status).toBe(200);
    const { rows: evidence } = await target.client.query<{ content: { body: string; anonymousWriterUserId: string } }>(
      `SELECT e.snapshot AS content FROM evidence_snapshots e JOIN report_targets t ON t.id = e.target_id
        WHERE t.channel_comment_id = $1`, [commentId]);
    expect(evidence[0].content).toMatchObject({ body: "通報される本文", anonymousWriterUserId: ids.get(bob) });
  });

  it("既定のチャンネル本体と、学校管理者が作成したチャンネルは通報できない", async () => {
    const { rows: [builtin] } = await target.client.query<{ id: string }>("SELECT id FROM channels WHERE builtin_code = 'chat'");
    expect((await api.report(alice, "channel", builtin.id)).status).toBe(404);
    const schoolChannel = await newChannel(school);
    expect((await api.get(alice, schoolChannel)).body.data.capabilities.canReport).toBe(false);
    expect((await api.report(alice, "channel", schoolChannel)).status).toBe(404);
  });

  it("anchorCommentId で、そのコメントを含むページを返す", async () => {
    const channelId = await newChannel(alice);
    const created: string[] = [];
    for (let index = 0; index < 5; index++) created.push(await newComment(bob, channelId, false, `ページ ${index}`));
    // 新しい順：4,3 | 2,1 | 0。最古のコメントは3ページ目。
    const page = await api.comments(alice, channelId, `?limit=2&anchorCommentId=${created[0]}`);
    expect(page.status, page.text).toBe(200);
    expect(page.body.data.items.map((item: { id: string }) => item.id)).toEqual([created[0]]);
    const middle = await api.comments(alice, channelId, `?limit=2&anchorCommentId=${created[2]}`);
    expect(middle.body.data.items.map((item: { id: string }) => item.id)).toEqual([created[2], created[1]]);
    const both = await api.comments(alice, channelId, `?limit=2&anchorCommentId=${created[0]}&cursor=x`);
    expect(both.status).toBe(400);
  });
});

describe("レビュー指摘の追加確認", () => {
  it("書き込みの再送でも現在の閲覧権限を確認し、親が非表示になった後は 404", async () => {
    const channelId = await newChannel(alice);
    const key = randomUUID();
    const body = { body: "非表示の前の書き込み", anonymous: false };
    expect((await api.write(bob, channelId, body, key)).status).toBe(201);
    const version = (await api.get(alice, channelId)).body.data.version;
    expect((await api.hideChannel(school, channelId, { expectedVersion: version, visibility: "hidden", reason })).status).toBe(200);
    const replayed = await api.write(bob, channelId, body, key);
    expect(replayed.status).toBe(404);
    expect(replayed.text).not.toContain(channelId);
  });

  it("親チャンネルの削除で、配下のコメントの案件は引継ぎ待ちになり、アプリ管理者に証拠・通報詳細・対応メモを返さない", async () => {
    const channelId = await newChannel(alice);
    const handed = await newComment(bob, channelId, false, "引継ぎの対象になるコメント");
    const redacted = await newComment(bob, channelId, true, "削除後に伏せるコメント");
    expect((await api.report(alice, "channel_comment", handed)).status).toBe(201);
    expect((await api.report(alice, "channel_comment", redacted)).status).toBe(201);
    const handedCase = await caseOf("channel_comment_id", handed);
    await assignCase(handedCase.id, otherAppManager);
    const redactedCase = await caseOf("channel_comment_id", redacted);
    await assignCase(redactedCase.id, school);
    expect((await cases.note(school, redactedCase.id, redactedCase.version)).status).toBe(200);
    // 匿名の証拠に保存した実際の書き手の利用者IDは、証拠の応答に含めない（API設計書 13節 EvidenceSnapshot）。
    const [evidence] = (await cases.evidence(school, redactedCase.id)).body.data.items;
    const before = await cases.evidenceDetail(school, redactedCase.id, evidence.id);
    expect(before.status).toBe(200);
    expect(before.body.data.content).toEqual({
      body: "削除後に伏せるコメント", writerLabel: expect.stringMatching(/^匿名#[0-9a-f]{4}$/), channelId,
    });
    expect(before.text).not.toContain(ids.get(bob));

    const latest = (await api.get(alice, channelId)).body.data.version;
    expect((await api.remove(alice, channelId, latest)).status).toBe(200);

    expect(await caseOf("channel_comment_id", handed)).toMatchObject({ assigneeId: null, handoffPending: true });
    const { rows: [handoff] } = await target.client.query<{ after_state: { trigger: string } }>(
      "SELECT after_state FROM report_actions WHERE case_id = $1 AND action_type = 'handoff_started'", [handedCase.id]);
    expect(handoff.after_state.trigger).toBe("target_deleted");
    expect(await caseOf("channel_comment_id", redacted)).toMatchObject({ assigneeId: ids.get(school), handoffPending: false });

    expect((await cases.evidenceDetail(school, redactedCase.id, evidence.id)).body.data).toMatchObject({ sourceDeleted: true });
    expect((await cases.evidenceDetail(appManager, redactedCase.id, evidence.id)).status).toBe(404);
    const submissions = await cases.submissions(appManager, redactedCase.id);
    expect(submissions.status).toBe(200);
    expect(submissions.body.data).toMatchObject({ items: [{ detail: null, detailRedacted: true }] });
    expect(submissions.text).not.toContain(reportDetail);
    const history = await cases.actions(appManager, redactedCase.id);
    expect(history.body.data.items).toContainEqual(expect.objectContaining({ note: null, noteRedacted: true }));
    expect(history.text).not.toContain(internalNote);
  });

  it("担当のアプリ管理者が非表示にしても案件を引き継がず、その後も同じ担当者が対応を続けられる", async () => {
    const channelId = await newChannel(alice);
    const commentId = await newComment(bob, channelId);
    expect((await api.report(alice, "channel_comment", commentId)).status).toBe(201);
    const reported = await caseOf("channel_comment_id", commentId);
    await assignCase(reported.id, otherAppManager);
    const hidden = await api.hideComment(otherAppManager, commentId,
      { expectedVersion: 1, visibility: "hidden", reason, sourceCaseId: reported.id });
    expect(hidden.status, hidden.text).toBe(200);
    const after = await caseOf("channel_comment_id", commentId);
    expect(after).toMatchObject({ assigneeId: ids.get(otherAppManager), handoffPending: false });
    // 非表示の後も、同じ担当者が対応メモを追加できる。
    const noted = await cases.note(otherAppManager, reported.id, after.version);
    expect(noted.status, noted.text).toBe(200);
    const { rows } = await target.client.query<{ action_type: string }>(
      "SELECT action_type FROM report_actions WHERE case_id = $1 ORDER BY created_at", [reported.id]);
    expect(rows.map((row) => row.action_type)).toEqual(expect.arrayContaining(["channel_hidden", "note_added"]));
    expect(rows.map((row) => row.action_type)).not.toContain("handoff_started");
  });

  it("既定のチャンネル本体は非表示にできず、配下のコメントは通報・非表示にできる", async () => {
    const { rows: [builtin] } = await target.client.query<{ id: string; version: number }>(
      "SELECT id, version FROM channels WHERE builtin_code = 'job_hunting'");
    for (const manager of [school, appManager]) {
      const refused = await api.hideChannel(manager, builtin.id, { expectedVersion: builtin.version, visibility: "hidden", reason });
      expect(refused.status).toBe(404);
    }
    expect((await api.get(school, builtin.id)).body.data.capabilities).toMatchObject({ canHide: false, canReport: false });
    const commentId = await newComment(bob, builtin.id);
    expect((await api.report(alice, "channel_comment", commentId)).status).toBe(201);
    expect((await api.hideComment(appManager, commentId, { expectedVersion: 1, visibility: "hidden", reason })).status).toBe(200);
    expect((await api.comment(alice, commentId)).body.data.publicationState).toBe("hidden");
  });

  it("同じ名前の並行作成は、一方だけが成功し、他方は 422 duplicate", async () => {
    const body = { name: `並行作成${randomUUID().slice(0, 8)}`, anonymous: false };
    const results = await Promise.all([api.create(alice, body), api.create(bob, body)]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 422]);
    const failed = results.find((result) => result.status === 422)!;
    expect(failed.body.error?.fields).toEqual([expect.objectContaining({ path: "name", code: "duplicate" })]);
    const { rows } = await target.client.query("SELECT 1 FROM channels WHERE name = $1", [body.name]);
    expect(rows).toHaveLength(1);
  });

  it("一覧と件数から非表示・削除済みを除き、30日を過ぎたチャンネルも書き込めばアクティブに戻る", async () => {
    const total = async () => (await api.list(bob, "?activity=active&limit=50")).body.meta?.page?.totalCount;
    const before = await total();
    const hidden = await newChannel(alice);
    const deleted = await newChannel(alice);
    expect(await total()).toBe(before! + 2);
    expect((await api.hideChannel(school, hidden, { expectedVersion: 1, visibility: "hidden", reason })).status).toBe(200);
    expect((await api.remove(alice, deleted, 1)).status).toBe(200);
    expect(await total()).toBe(before);
    const listed = (await api.list(bob, "?activity=active&limit=50")).body.data.items.map((item: { id: string }) => item.id);
    expect(listed).not.toContain(hidden);
    expect(listed).not.toContain(deleted);

    const revived = await newChannel(alice);
    await target.client.query("UPDATE channels SET created_at = now() - interval '40 days' WHERE id = $1", [revived]);
    const inactive = async () => (await api.list(bob, "?activity=inactive&limit=50")).body.data.items
      .map((item: { id: string }) => item.id);
    expect(await inactive()).toContain(revived);
    await newComment(bob, revived);
    expect(await inactive()).not.toContain(revived);
    const active = (await api.list(bob, "?activity=active&limit=50")).body.data.items.map((item: { id: string }) => item.id);
    expect(active).toContain(revived);
  });
});

describe("受入条件の追加確認（Issue #157 AC-01〜AC-04）", () => {
  /** 利用者の状態を変えて確認し、終わったら必ず元に戻す。 */
  async function withUserState(
    username: string, column: "account_status" | "profile_state", value: string, restore: string, check: () => Promise<void>,
  ) {
    const set = (state: string) =>
      target.client.query(`UPDATE community_users SET ${column} = $2 WHERE user_id = $1`, [ids.get(username), state]);
    await set(value);
    try { await check(); } finally { await set(restore); }
  }

  it("停止中は本人削除・管理操作を含むすべてのチャンネルAPIと通報が 403 ACCOUNT_SUSPENDED で、何も変わらない", async () => {
    const channelId = await newChannel(bob);
    const commentId = await newComment(bob, channelId, true);
    const alias = (await api.comment(alice, commentId)).body.data.writer.alias;
    const version = (await api.get(bob, channelId)).body.data.version;
    const hide = { expectedVersion: 1, visibility: "hidden", reason };
    const expectSuspended = async (username: string, calls: Record<string, () => ReturnType<typeof api.get>>) =>
      withUserState(username, "account_status", "suspended", "active", async () => {
        for (const [name, call] of Object.entries(calls)) {
          const response = await call();
          expect([name, response.status, response.body.error?.code]).toEqual([name, 403, "ACCOUNT_SUSPENDED"]);
        }
      });
    await expectSuspended(bob, {
      "API-CH-01": () => api.list(bob),
      "API-CH-02": () => api.create(bob, { name: "停止中の作成", anonymous: false }),
      "API-CH-03": () => api.get(bob, channelId),
      "API-CH-04": () => api.remove(bob, channelId, version),
      "API-CH-05": () => api.comments(bob, channelId),
      "API-CH-06": () => api.write(bob, channelId, { body: "停止中の書き込み", anonymous: false }),
      "API-CH-07": () => api.removeComment(bob, commentId, 1),
      "API-CH-08": () => api.comment(bob, commentId),
      "API-CH-09": () => api.reserve(bob, channelId),
    });
    await expectSuspended(alice, { 通報: () => api.report(alice, "channel_comment", commentId) });
    await expectSuspended(appManager, {
      "API-ACH-01": () => api.hideChannel(appManager, channelId, { ...hide, expectedVersion: version }),
      "API-ACH-02": () => api.hideComment(appManager, commentId, hide),
    });
    await expectSuspended(school, { "API-ACH-03": () => api.reveal(school, channelId, alias) });
    expect((await api.get(bob, channelId)).body.data).toMatchObject({ publicationState: "public", version });
    expect((await api.comments(bob, channelId)).body.data.items)
      .toEqual([expect.objectContaining({ id: commentId, publicationState: "public", version: 1 })]);
  });

  it("プロフィール非表示中は作成・書き込み・記号の確保を拒否し、自分のコメントとチャンネルは削除できる", async () => {
    const channelId = await newChannel(bob);
    const commentId = await newComment(bob, channelId);
    await withUserState(bob, "profile_state", "hidden", "public", async () => {
      for (const response of [
        await api.create(bob, { name: "非表示中の作成2", anonymous: false }),
        await api.write(bob, channelId, { body: "非表示中の書き込み", anonymous: false }),
        await api.reserve(bob, channelId),
      ]) expect([response.status, response.body.error?.code]).toEqual([403, "PROFILE_WRITE_RESTRICTED"]);
      expect((await api.removeComment(bob, commentId, 1)).status).toBe(200);
      const version = (await api.get(bob, channelId)).body.data.version;
      expect((await api.remove(bob, channelId, version)).status).toBe(200);
    });
    expect((await api.get(alice, channelId)).body.data.publicationState).toBe("deleted");
  });

  it("アプリ管理者のコメントは、匿名でも学校管理者だけが非表示・復元できる", async () => {
    const channelId = await newChannel(alice);
    for (const anonymous of [false, true]) {
      const commentId = await newComment(otherAppManager, channelId, anonymous);
      const hide = { expectedVersion: 1, visibility: "hidden", reason };
      const restore = { expectedVersion: 2, visibility: "public" };
      for (const manager of [appManager, otherAppManager]) {
        expect((await api.hideComment(manager, commentId, hide)).status).toBe(403);
      }
      expect((await api.hideComment(school, commentId, hide)).status).toBe(200);
      for (const manager of [appManager, otherAppManager]) {
        expect((await api.hideComment(manager, commentId, restore)).status).toBe(403);
      }
      expect((await api.hideComment(school, commentId, restore)).status).toBe(200);
    }
  });

  it("通知は管理者の非表示だけで作り、作成・書き込み・復元・本人削除では作らない", async () => {
    const count = async () =>
      (await target.client.query<{ n: number }>("SELECT count(*)::int AS n FROM notifications")).rows[0].n;
    const before = await count();
    const channelId = await newChannel(alice);
    const commentId = await newComment(bob, channelId);
    expect((await api.hideComment(alice, commentId, { expectedVersion: 1, visibility: "hidden", reason })).status).toBe(403);
    expect(await count()).toBe(before);
    expect((await api.hideComment(school, commentId, { expectedVersion: 1, visibility: "hidden", reason })).status).toBe(200);
    expect(await count()).toBe(before + 1);
    expect((await api.hideComment(school, commentId, { expectedVersion: 2, visibility: "public" })).status).toBe(200);
    expect((await api.removeComment(bob, commentId, 3)).status).toBe(200);
    const version = (await api.get(alice, channelId)).body.data.version;
    expect((await api.remove(alice, channelId, version)).status).toBe(200);
    expect(await count()).toBe(before + 1);
  });

  it("匿名の通報可否は書き手で変わらず、詳細・一覧・エラー・通知に書き手の利用者ID・表示名・所属が出ない", async () => {
    // 在校生・アプリ管理者（在校生）・アプリ管理者（卒業生）の匿名の書き込みを、一般利用者の alice が見る。
    for (const writer of [bob, appManager, otherAppManager]) {
      const channelId = await newChannel(writer, true);
      const commentId = await newComment(writer, channelId, true);
      const view = await api.get(alice, channelId);
      const comment = await api.comment(alice, commentId);
      // 書き手の項目は記号と本人かどうかだけで、所属などの項目を持たない。
      const anonymousWriter = { anonymous: true, alias: expect.stringMatching(/^[0-9a-f]{4}$/), isSelf: false };
      expect(view.body.data.creator).toEqual(anonymousWriter);
      expect(comment.body.data.writer).toEqual(anonymousWriter);
      expect(view.body.data.capabilities.canReport).toBe(true);
      expect(comment.body.data.capabilities.canReport).toBe(true);

      const errors = [
        await api.removeComment(alice, commentId, 1),
        await api.remove(alice, channelId, view.body.data.version),
        await api.reveal(alice, channelId, comment.body.data.writer.alias),
        await api.hideComment(alice, commentId, { expectedVersion: 1, visibility: "hidden", reason }),
      ];
      expect(errors.map((response) => response.status)).toEqual([404, 404, 403, 403]);

      // alice のチャンネルに匿名で書き込まれた後、そのチャンネルの非表示の通知が alice に届く。
      const ownChannel = await newChannel(alice);
      await newComment(writer, ownChannel, true);
      const version = (await api.get(alice, ownChannel)).body.data.version;
      const listNotifications = async () =>
        read(await notificationsRoute(request(alice, "/api/v1/notifications?limit=50"), {} as never));
      type Notice = { id: string; kind: string; message: string };
      const known = new Set((await listNotifications()).body.data.items.map((item: Notice) => item.id));
      expect((await api.hideChannel(school, ownChannel, { expectedVersion: version, visibility: "hidden", reason })).status).toBe(200);
      const notifications = await listNotifications();
      expect(notifications.status).toBe(200);
      // 以前の通知と取り違えないよう、この非表示で増えた1件だけを調べる。
      const added: Notice[] = notifications.body.data.items.filter((item: Notice) => !known.has(item.id));
      expect(added).toEqual([expect.objectContaining({ kind: "channel_hidden", message: expect.stringContaining(reason) })]);
      const opened = await read(await notificationTargetRoute(request(alice, `/api/v1/notifications/${added[0].id}/target`),
        { params: Promise.resolve({ notificationId: added[0].id }) }));
      expect(opened.body.data).toEqual({ state: "available", path: `/channels/${ownChannel}` });

      // 取得の失敗や対象の欠落で「含まれない」が成り立たないよう、対象が載っていることを先に確かめる。
      const comments = await api.comments(alice, channelId);
      const list = await api.list(alice, "?limit=50");
      for (const response of [view, comment, comments, list]) expect(response.status, response.text).toBe(200);
      expect(comments.body.data.items).toContainEqual(expect.objectContaining({ id: commentId, writer: anonymousWriter }));
      expect(list.body.data.items).toContainEqual(expect.objectContaining({ id: channelId }));

      for (const response of [view, comment, comments, list, ...errors, notifications, opened]) {
        expect(response.text).not.toContain(ids.get(writer));
        expect(response.text).not.toContain(names.get(writer));
        expect(response.text).not.toMatch(/"(baseRole|affiliation)"/);
      }
    }
  });

  it("30日の境目の直前はアクティブ、過ぎると非アクティブに区分する", async () => {
    const channelId = await newChannel(alice);
    const listedIn = async () => {
      const found: string[] = [];
      for (const activity of ["active", "inactive"]) {
        const list = await api.list(bob, `?activity=${activity}&limit=50`);
        if (list.body.data.items.some((item: { id: string }) => item.id === channelId)) found.push(activity);
      }
      return found;
    };
    const setAge = (offset: string) => target.client.query(
      "UPDATE channels SET created_at = now() - interval '30 days' + $2::interval WHERE id = $1", [channelId, offset]);
    // 区分は取得時のDBの時刻で決まるため、直前の側には処理時間の余裕を1分とる。
    await setAge("1 minute");
    expect(await listedIn()).toEqual(["active"]);
    await setAge("-1 second");
    expect(await listedIn()).toEqual(["inactive"]);
  });
});
