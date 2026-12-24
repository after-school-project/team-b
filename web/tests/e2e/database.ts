import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";

/**
 * 画面からはまだ変更できない利用者の状態（権限の解除など）を、E2E専用の使い捨てDBで直接用意する。
 * 接続には、アプリと同じ `DATABASE_URL`（アプリ用ロール）を使う。準備手順は docs/development/quality-and-poc.md を参照する。
 *
 * 利用者の状態を書き換え、再公開申請と通知を削除するため、使い捨てDBとして起動したサーバーだけで実行する。
 * 接続先は接続する前に確認する。さらに、接続URLだけでは、ポートを公開した通常の開発DBと区別できないため、サーバー自身の `cluster_name` でも判定する。
 * 既定値は空で、E2E専用のDBを起動するときのオプション（`-c cluster_name=team-b-e2e`）でだけ設定する。
 */
export const disposableClusterName = "team-b-e2e";

class NotDisposableDatabase extends Error {}

const refusal = "DATABASE_URL の接続先がE2E専用の使い捨てDBではないため、状態を変更しません。"
  + "docs/development/quality-and-poc.md の手順でDBを起動してください。";

/** 手順どおりに起動したE2E用DBの、アプリ用ロールの接続先。 */
const e2eDatabase = { host: "127.0.0.1", port: 5432, database: "team_b_dev", user: "team_b_app" } as const;

/**
 * 接続URLがE2E用DBの接続先だけを表すことを確認し、`pg` に渡す接続設定を返す。それ以外は null。
 * URL の文字列を `pg` に渡すと、クエリーによる上書きや、先頭の空白の解釈の違いで、確認した接続先と別のサーバーへ接続し得る。
 * そのため、接続先は固定値、パスワードは確認した URL から取り出した値だけを渡す。
 * 解析エラーは接続情報を含み得るため、例外にせず拒否する。
 */
function e2eDatabaseConfig(value: string) {
  try {
    const url = new URL(value);
    const password = decodeURIComponent(url.password);
    const matches = url.protocol === "postgresql:" && url.hostname === e2eDatabase.host &&
      url.port === String(e2eDatabase.port) && url.pathname === "/" + e2eDatabase.database &&
      url.username === e2eDatabase.user && password !== "" && url.search === "" && url.hash === "";
    return matches ? { ...e2eDatabase, password } : null;
  } catch {
    return null;
  }
}

async function withDatabase<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("E2E用DBの DATABASE_URL を設定してください。");
  // 別のサーバーへ資格情報を送らないよう、接続先は接続する前に確認する。
  const config = e2eDatabaseConfig(connectionString);
  if (!config) throw new NotDisposableDatabase(refusal);
  const client = new Client(config);
  try {
    await client.connect();
    const { rows } = await client.query<{ name: string }>("SELECT current_setting('cluster_name') AS name");
    if (rows[0]?.name !== disposableClusterName) {
      throw new NotDisposableDatabase(refusal);
    }
    return await run(client);
  } catch (error) {
    if (error instanceof NotDisposableDatabase) throw error;
    // 接続情報を含み得る元の例外は出さない。
    throw new Error(`E2E用DBの操作に失敗しました（${(error as { code?: string }).code ?? "接続エラー"}）。`);
  } finally {
    await client.end().catch(() => {});
  }
}

export async function userIdOf(username: string): Promise<string> {
  const id = await withDatabase(async (client) =>
    (await client.query<{ id: string }>('SELECT id FROM "user" WHERE username = $1', [username])).rows[0]?.id);
  if (!id) throw new Error(`${username} がE2E用DBにありません。`);
  return id;
}

type UserState = {
  profileState?: "public" | "hidden"; appManager?: boolean; baseRole?: "student" | "alumni"; isGraduating?: boolean;
};

/** 利用者の公開状態・アプリ管理者の権限・所属区分を設定する。 */
export async function setUserState(username: string, state: UserState) {
  const userId = await userIdOf(username);
  await withDatabase((client) => client.query(
    `UPDATE community_users SET profile_state = coalesce($2, profile_state), app_manager = coalesce($3, app_manager),
      base_role = coalesce($4, base_role), is_graduating = coalesce($5, is_graduating) WHERE user_id = $1`,
    [userId, state.profileState ?? null, state.appManager ?? null, state.baseRole ?? null, state.isGraduating ?? null],
  ));
}

const temporaryPrefix = "e2e-graduating-";

/** 卒業予定の在校生を、指定した学科で一時的に作る。終わったら `removeGraduatingStudents` で消す。 */
export async function createGraduatingStudents(department: string, count: number) {
  await withDatabase(async (client) => {
    for (let index = 0; index < count; index++) {
      const userId = temporaryPrefix + String(index).padStart(3, "0");
      await client.query('INSERT INTO "user" (id, name, email) VALUES ($1, $1, $2)', [userId, `${userId}@example.invalid`]);
      await client.query(`INSERT INTO community_users (user_id, base_role, is_graduating, eligibility_status, provisioning_status)
        VALUES ($1, 'student', true, 'verified', 'ready')`, [userId]);
      const { rows } = await client.query<{ id: string }>(
        "INSERT INTO profile_revisions (user_id, revision_no, display_name, department) VALUES ($1, 1, $1, $2) RETURNING id",
        [userId, department],
      );
      await client.query("INSERT INTO profiles (user_id, current_revision_id) VALUES ($1, $2)", [userId, rows[0].id]);
    }
  });
}

/**
 * パスワードを変更するテスト専用の利用者を用意する。seed の利用者のパスワードを変えると、accounts.json と一致しなくなり、
 * 並行するほかのテストのセッションも失効するため、seed の利用者は使わない。
 * 監査ログが利用者を参照するため削除はせず、同じログインIDを初期状態に戻して繰り返し使う。
 */
export async function preparePasswordUser(username: `e2e_password_${string}`, password: string, changeRequired: boolean) {
  const hash = await hashPassword(password);
  await withDatabase(async (client) => {
    await client.query(`INSERT INTO "user" (id, name, email, username) VALUES ($1, $1, $2, $1) ON CONFLICT (id) DO NOTHING`,
      [username, `${username}@example.invalid`]);
    await client.query(`INSERT INTO account (id, account_id, provider_id, user_id, password, updated_at)
      VALUES ($1, $1, 'credential', $1, $2, now()) ON CONFLICT (id) DO UPDATE SET password = EXCLUDED.password`, [username, hash]);
    await client.query(`INSERT INTO community_users (user_id, base_role, eligibility_status, provisioning_status, password_change_required)
      VALUES ($1, 'staff', 'verified', 'ready', $2)
      ON CONFLICT (user_id) DO UPDATE SET password_change_required = EXCLUDED.password_change_required`, [username, changeRequired]);
    await client.query(`INSERT INTO identity_records (user_id, private_real_name, school_reference)
      VALUES ($1, '架空 e2eの利用者', $1) ON CONFLICT (user_id) DO NOTHING`, [username]);
    await client.query(`WITH revision AS (
        INSERT INTO profile_revisions (user_id, revision_no, display_name) VALUES ($1, 1, 'e2eの利用者')
        ON CONFLICT (user_id, revision_no) DO NOTHING RETURNING id)
      INSERT INTO profiles (user_id, current_revision_id) SELECT $1, id FROM revision`, [username]);
    await client.query("DELETE FROM passkey WHERE user_id = $1", [username]);
    await client.query("DELETE FROM session WHERE user_id = $1", [username]);
  });
}

/** ログインからの時間が過ぎたことにする。 */
export async function ageSessions(userId: string, interval: string) {
  await withDatabase((client) =>
    client.query("UPDATE session SET created_at = created_at - $2::interval WHERE user_id = $1", [userId, interval]));
}

/** ほかの端末でパスキーを登録・削除したことにする。一覧と件数の確認だけに使い、このパスキーではログインできない。 */
export async function addPasskeyElsewhere(userId: string, name: string) {
  await withDatabase((client) => client.query(
    `INSERT INTO passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, created_at)
      VALUES (gen_random_uuid(), $2, 'e2e', $1, gen_random_uuid(), 0, 'singleDevice', false, now())`, [userId, name]));
}

export async function deletePasskeyElsewhere(userId: string, name: string) {
  await withDatabase((client) => client.query("DELETE FROM passkey WHERE user_id = $1 AND name = $2", [userId, name]));
}

/** 別の更新があったときと同じように、利用者の版番号だけを進める。 */
export async function bumpUserVersion(userId: string) {
  await withDatabase((client) => client.query("UPDATE community_users SET version = version + 1 WHERE user_id = $1", [userId]));
}

export async function removeGraduatingStudents() {
  await withDatabase(async (client) => {
    for (const table of ["graduation_changes", "profiles", "profile_revisions", "community_users"]) {
      await client.query(`DELETE FROM ${table} WHERE user_id LIKE $1`, [temporaryPrefix + "%"]);
    }
    await client.query('DELETE FROM "user" WHERE id LIKE $1', [temporaryPrefix + "%"]);
  });
}

/** 再公開申請と、それに関する通知を消し、公開中の状態に戻す（同じDBで繰り返し実行できるようにする）。 */
export async function resetProfileReviews(username: string) {
  const userId = await userIdOf(username);
  await withDatabase(async (client) => {
    await client.query("DELETE FROM notifications WHERE recipient_id = $1 AND profile_review_id IS NOT NULL", [userId]);
    await client.query("DELETE FROM profile_reviews WHERE user_id = $1", [userId]);
    await client.query("UPDATE community_users SET profile_state = 'public' WHERE user_id = $1", [userId]);
  });
}

type NewQuestion = {
  title: string; body?: string; category?: string; resolution?: "open" | "resolved"; hidden?: boolean; deleted?: boolean;
};

/** Q&Aの質問を、本文の末尾に目印を付けて作り、IDを渡した順に返す。終わったら `removeQuestions` で消す。 */
export async function createQuestions(marker: string, questions: NewQuestion[]): Promise<string[]> {
  const authorId = await userIdOf("poc_s001");
  return withDatabase(async (client) => {
    const ids: string[] = [];
    for (const question of questions) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO qa_questions (author_id, category_id, title, body_markdown, author_label, resolution, forced_hidden_at, deleted_at)
        VALUES ($1, (SELECT id FROM qa_categories WHERE code = $2), $3, $4, 'e2eの投稿者名', $5,
          CASE WHEN $6 THEN now() END, CASE WHEN $7 THEN now() END) RETURNING id`,
        [authorId, question.category ?? "learning", question.title, `${question.body ?? "本文"}\n\n${marker}`,
          question.resolution ?? "open", question.hidden ?? false, question.deleted ?? false],
      );
      ids.push(rows[0].id);
    }
    return ids;
  });
}

/** 質問に回答を1件作る。質問と一緒に `removeQuestions` で消える。 */
export async function createAnswer(questionId: string, username: string, body: string): Promise<string> {
  return (await createAnswers(questionId, username, [body]))[0];
}

/** 質問に回答を、渡した順に作成日時が古い順になるよう作る。質問と一緒に `removeQuestions` で消える。 */
export async function createAnswers(questionId: string, username: string, bodies: string[]): Promise<string[]> {
  const authorId = await userIdOf(username);
  return withDatabase(async (client) => {
    const ids: string[] = [];
    for (const [index, body] of bodies.entries()) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO qa_responses (question_id, author_id, kind, body_markdown, author_label, created_at, updated_at)
        VALUES ($1, $2, 'answer', $3, 'e2eの回答者名', now() - make_interval(secs => $4), now() - make_interval(secs => $4))
        RETURNING id`, [questionId, authorId, body, bodies.length - index]);
      ids.push(rows[0].id);
    }
    return ids;
  });
}

/** 目印の付いた質問を消す。回答等と、質問・回答等への通知も先に消す。 */
export async function removeQuestions(marker: string, username?: string) {
  const questions = `SELECT id FROM qa_questions WHERE right(body_markdown, length($1)) = $1
      AND (($2::text IS NULL AND author_label = 'e2eの投稿者名')
        OR author_id = (SELECT id FROM "user" WHERE username = $2))`;
  const responses = `SELECT id FROM qa_responses WHERE question_id IN (${questions})`;
  await withDatabase(async (client) => {
    const values = [marker, username ?? null];
    await client.query(`DELETE FROM notifications WHERE qa_question_id IN (${questions}) OR qa_response_id IN (${responses})`, values);
    await client.query(`DELETE FROM qa_responses WHERE id IN (${responses})`, values);
    await client.query(`DELETE FROM qa_questions WHERE id IN (${questions})`, values);
  });
}

/** テスト対象に紐づく案件と証拠を、呼び出し元のトランザクションで片付ける。 */
async function removeReports(client: Client, column: "question_id" | "response_id" | "subject_user_id" | "channel_id" | "channel_comment_id", id: string) {
  const targets = `SELECT id FROM report_targets WHERE ${column} = $1`;
  const cases = `SELECT id FROM report_cases WHERE target_id IN (${targets})`;
  for (const table of ["report_case_evidence", "report_actions", "reports"]) {
    await client.query(`DELETE FROM ${table} WHERE case_id IN (${cases})`, [id]);
  }
  await client.query(`DELETE FROM report_cases WHERE target_id IN (${targets})`, [id]);
  await client.query(`DELETE FROM evidence_snapshots WHERE target_id IN (${targets})`, [id]);
  await client.query(`DELETE FROM report_targets WHERE ${column} = $1`, [id]);
}

/** 質問・回答等、またはチャンネル・コメントを対象とする最新の通報案件のIDを返す。 */
export async function reportCaseIdOf(
  targetId: string, targetType: "question" | "response" | "channel" | "channel_comment" = "question",
): Promise<string> {
  const column = `${targetType}_id`;
  return withDatabase(async (client) => {
    const { rows: [row] } = await client.query<{ id: string }>(`SELECT report_cases.id FROM report_cases
      JOIN report_targets ON report_targets.id = report_cases.target_id
      WHERE report_targets.${column} = $1 ORDER BY report_cases.created_at DESC LIMIT 1`, [targetId]);
    if (!row) throw new Error("投稿の通報案件が見つかりません。");
    return row.id;
  });
}

/** テストで作った質問とその回答等への通報・証拠を片付ける。監査ログはアプリ用ロールでは消去できない。 */
export async function removeQuestionReports(questionId: string) {
  await withDatabase(async (client) => {
    await client.query("BEGIN");
    await removeReports(client, "question_id", questionId);
    const { rows } = await client.query<{ id: string }>("SELECT id FROM qa_responses WHERE question_id = $1", [questionId]);
    for (const { id } of rows) await removeReports(client, "response_id", id);
    await client.query("COMMIT");
  });
}

/**
 * ログインしない一時的な利用者を、本人確認情報とプロフィール付きで作る。終わったら `removeTemporaryUser` で消す。
 * アカウントの停止など、ほかのテストがログインに使う seed の利用者へ影響する操作の確認に使う。
 */
export async function createTemporaryUser(userId: string, displayName: string) {
  await withDatabase(async (client) => {
    await client.query("BEGIN");
    await client.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)', [userId, displayName, `${userId}@example.invalid`]);
    await client.query(`INSERT INTO community_users (user_id, base_role, eligibility_status, provisioning_status)
      VALUES ($1, 'student', 'verified', 'ready')`, [userId]);
    await client.query(`INSERT INTO identity_records (user_id, private_real_name, school_reference, verification_note)
      VALUES ($1, '架空ユーザー（E2E）', $1, 'E2E用の架空データ')`, [userId]);
    await client.query(`WITH revision AS (
      INSERT INTO profile_revisions (user_id, revision_no, display_name) VALUES ($1, 1, $2) RETURNING id
    ) INSERT INTO profiles (user_id, current_revision_id) SELECT $1, id FROM revision`, [userId, displayName]);
    await client.query("COMMIT");
  });
}

/** 対象と操作が一致する最新の監査ログのIDを返す。 */
export async function latestAuditLogIdOf(targetId: string, actionType: string): Promise<string> {
  const id = await withDatabase(async (client) => (await client.query<{ id: string }>(
    "SELECT id FROM audit_logs WHERE target_id = $1 AND action_type = $2 ORDER BY created_at DESC, id DESC LIMIT 1",
    [targetId, actionType],
  )).rows[0]?.id);
  if (!id) throw new Error(`${actionType} の監査ログがE2E用DBにありません。`);
  return id;
}

/** `createTemporaryUser` で作った利用者と、停止・解除の記録を消す。監査ログはアプリ用ロールでは消去できないため残る。 */
export async function removeTemporaryUser(userId: string) {
  await withDatabase(async (client) => {
    await client.query("BEGIN");
    await client.query("DELETE FROM notifications WHERE recipient_id = $1", [userId]);
    for (const table of ["account_restrictions", "identity_records", "profiles", "profile_revisions", "community_users"]) {
      await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
    }
    await client.query('DELETE FROM "user" WHERE id = $1', [userId]);
    await client.query("COMMIT");
  });
}

/** 独立したプロフィールと、そのプロフィールへの通報案件を作る。 */
export async function createProfileReportCase(userId: string, { handoffPending = false } = {}) {
  return withDatabase(async (client) => {
    await client.query("BEGIN");
    await client.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
      [userId, "通報案件の検証用利用者", `${userId}@example.invalid`]);
    await client.query(`INSERT INTO community_users (user_id, base_role, eligibility_status, provisioning_status)
      VALUES ($1, 'student', 'verified', 'ready')`, [userId]);
    await client.query(`WITH revision AS (
      INSERT INTO profile_revisions (user_id, revision_no, display_name) VALUES ($1, 1, $2) RETURNING id
    ) INSERT INTO profiles (user_id, current_revision_id) SELECT $1, id FROM revision`, [userId, "通報案件の検証用利用者"]);
    const { rows: [report] } = await client.query<{ case_id: string }>(`WITH target AS (
      INSERT INTO report_targets (kind, subject_user_id) VALUES ('profile', $1) RETURNING id
    ), created AS (
      INSERT INTO report_cases (target_id, assignee_id, handoff_pending)
      SELECT target.id, CASE WHEN $2 THEN NULL ELSE "user".id END, $2
      FROM target CROSS JOIN "user" WHERE username = 'poc_school' RETURNING id
    ) INSERT INTO reports (case_id, reporter_id, reason_code)
      SELECT created.id, "user".id, 'personal_information' FROM created CROSS JOIN "user"
      WHERE username = 'poc_s002' RETURNING case_id`, [userId, handoffPending]);
    await client.query("COMMIT");
    return report.case_id;
  });
}

export async function removeProfileReportCase(userId: string) {
  await withDatabase(async (client) => {
    await client.query("BEGIN");
    await removeReports(client, "subject_user_id", userId);
    await client.query("DELETE FROM notifications WHERE recipient_id = $1", [userId]);
    await client.query("DELETE FROM profiles WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM profile_revisions WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM community_users WHERE user_id = $1", [userId]);
    await client.query('DELETE FROM "user" WHERE id = $1', [userId]);
    await client.query("COMMIT");
  });
}

type NewEvent = {
  title: string; ended?: boolean; cancellationReason?: string; externalUrl?: string;
  /** 対面のまま残す参加方法（形式で必須ではない項目）。 */
  participationInfo?: string;
  hidden?: boolean;
  /** 指定すると、この題名の審査中の編集申請を作る。 */
  pendingEditTitle?: string;
  /** 主催者。既定は在校生（poc_s001）。学校職員（poc_school）の編集は審査を経ずに保存される。 */
  author?: "poc_s001" | "poc_school";
};

/** 公開済みのイベントを、題名の先頭に目印を付けて作り、IDを渡した順に返す。終わったら `removeEvents` で消す。 */
export async function createEvents(marker: string, items: NewEvent[]): Promise<string[]> {
  const [studentId, staffId] = await Promise.all([userIdOf("poc_s001"), userIdOf("poc_school")]);
  return withDatabase(async (client) => {
    const ids: string[] = [];
    for (const item of items) {
      const staff = item.author === "poc_school";
      const { rows: [event] } = await client.query<{ id: string }>(
        `INSERT INTO events (author_id, origin_kind, cancelled_at, cancellation_reason, forced_hidden_at)
        VALUES ($1, $4, CASE WHEN $2::text IS NOT NULL THEN now() END, $2, CASE WHEN $3 THEN now() END) RETURNING id`,
        [staff ? staffId : studentId, item.cancellationReason ?? null, item.hidden ?? false, staff ? "staff" : "student"],
      );
      const { rows: [revision] } = await client.query<{ id: string }>(
        `INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, ends_at, format, venue,
          participation_info, external_url)
        -- 日時は分の境界に固定の秒数を足し、実行時刻によらず分未満の端数を持たせる（編集で端数を保持するかの確認に使う）。
        VALUES ($1, 1, $2, 'e2eのイベント本文',
          date_trunc('minute', now()) + CASE WHEN $3 THEN interval '-2 days' ELSE interval '2 days' END + interval '17.832 seconds',
          -- 終了日時はミリ秒で表せない500マイクロ秒の端数を必ず持たせ、画面の datetime の丸めを毎回同じ条件で確認する。
          date_trunc('minute', now()) + CASE WHEN $3 THEN interval '-1 day' ELSE interval '3 days' END
            + interval '7 seconds 500 microseconds', 'in_person', 'e2eの会場', $5, $4) RETURNING id`,
        [event.id, `${marker} ${item.title}`, item.ended ?? false, item.externalUrl ?? null, item.participationInfo ?? null],
      );
      await client.query("UPDATE events SET public_revision_id = $2, first_published_at = now() WHERE id = $1", [event.id, revision.id]);
      if (item.pendingEditTitle) {
        const { rows: [edit] } = await client.query<{ id: string }>(
          `INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, format, venue)
          VALUES ($1, 2, $2, 'e2eの編集申請本文', date_trunc('minute', now()) + interval '2 days', 'in_person', 'e2eの会場')
          RETURNING id`, [event.id, `${marker} ${item.pendingEditTitle}`],
        );
        await client.query(`INSERT INTO event_requests (event_id, revision_id, request_kind, status, submitted_at)
          VALUES ($1, $2, 'edit', 'pending', now() - interval '1 hour')`, [event.id, edit.id]);
      }
      ids.push(event.id);
    }
    return ids;
  });
}

type NewEventRequest = {
  title: string; status: "pending" | "rejected" | "withdrawn"; reason?: string;
  /** 開始日を過去（2日前）にする。審査中の新規申請では「開催日の修正が必要」になる。 */
  pastStart?: boolean;
};

/**
 * 未公開のイベントと、その新規申請（審査中・却下・取り下げ済み）を poc_s001 で作り、`{ eventId, requestId }` を渡した順に返す。
 * `reason` は却下では却下理由、取り下げでは取り下げ理由。
 * 審査結果は直接作る。終わったら `removeEvents` で消す。
 */
export async function createEventRequests(marker: string, items: NewEventRequest[]) {
  const [authorId, reviewerId] = await Promise.all([userIdOf("poc_s001"), userIdOf("poc_school")]);
  return withDatabase(async (client) => {
    const created: { eventId: string; requestId: string }[] = [];
    for (const item of items) {
      const { rows: [event] } = await client.query<{ id: string }>(
        "INSERT INTO events (author_id, origin_kind) VALUES ($1, 'student') RETURNING id", [authorId]);
      const { rows: [revision] } = await client.query<{ id: string }>(
        `INSERT INTO event_revisions (event_id, revision_no, title, description, starts_at, format, venue)
        VALUES ($1, 1, $2, 'e2eの申請本文',
          date_trunc('minute', now()) + CASE WHEN $3 THEN interval '-2 days' ELSE interval '5 days' END, 'in_person', 'e2eの会場')
        RETURNING id`,
        [event.id, `${marker} ${item.title}`, item.pastStart ?? false],
      );
      const rejected = item.status === "rejected";
      const { rows: [request] } = await client.query<{ id: string }>(
        `INSERT INTO event_requests (event_id, revision_id, request_kind, status, submitted_at, reviewer_id, decided_at,
          decision_reason, withdrawal_reason)
        VALUES ($1, $2, 'new', $3, now() - interval '1 hour', CASE WHEN $4 THEN $5 END, CASE WHEN $4 THEN now() END,
          $6, $7) RETURNING id`,
        [event.id, revision.id, item.status, rejected, reviewerId,
          rejected ? item.reason ?? null : null, item.status === "withdrawn" ? item.reason ?? null : null],
      );
      created.push({ eventId: event.id, requestId: request.id });
    }
    return created;
  });
}

/** イベントの申請を受付日時の順に返す。受付日時はミリ秒単位の UNIX 時刻。 */
export async function eventRequestsOf(eventId: string) {
  return withDatabase(async (client) => {
    const { rows } = await client.query<{ id: string; status: string; title: string; submittedAt: number }>(
      `SELECT r.id, r.status, v.title, (extract(epoch FROM r.submitted_at) * 1000)::float8 AS "submittedAt"
      FROM event_requests r JOIN event_revisions v ON v.id = r.revision_id
      WHERE r.event_id = $1 ORDER BY r.submitted_at, r.id`, [eventId],
    );
    return rows;
  });
}

/** イベントの版を番号順に返す。日時は API の入力精度に合わせ、ミリ秒単位の UNIX 時刻（切り捨て）で返す。 */
export async function eventRevisionsOf(eventId: string) {
  return withDatabase(async (client) => {
    const { rows } = await client.query<{ title: string; startsAt: number; endsAt: number | null; participationInfo: string | null }>(
      `SELECT title, floor(extract(epoch FROM starts_at) * 1000)::float8 AS "startsAt",
        floor(extract(epoch FROM ends_at) * 1000)::float8 AS "endsAt", participation_info AS "participationInfo"
      FROM event_revisions WHERE event_id = $1 ORDER BY revision_no`, [eventId],
    );
    return rows;
  });
}

/** 目印の付いたイベントを消す。 */
export async function removeEvents(marker: string) {
  await withDatabase(async (client) => {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string }>(
      "SELECT DISTINCT event_id AS id FROM event_revisions WHERE starts_with(title, $1 || ' ')", [marker],
    );
    const ids = rows.map(({ id }) => id);
    await client.query(`DELETE FROM notifications WHERE event_request_id IN (
      SELECT id FROM event_requests WHERE event_id = ANY($1::uuid[]))`, [ids]);
    await client.query("DELETE FROM event_requests WHERE event_id = ANY($1::uuid[])", [ids]);
    await client.query("UPDATE events SET public_revision_id = NULL WHERE id = ANY($1::uuid[])", [ids]);
    await client.query("DELETE FROM event_revisions WHERE event_id = ANY($1::uuid[])", [ids]);
    await client.query("DELETE FROM events WHERE id = ANY($1::uuid[])", [ids]);
    await client.query("COMMIT");
  });
}

type NewNotification = { message: string; read?: boolean; minutesAgo?: number };

/**
 * 利用者宛ての通知を、event_key に目印を付けて作る。対象は受信者本人のプロフィール（profile_hidden）にして、
 * ほかのデータに依存させない。終わったら `removeNotifications` で消す。
 */
export async function createNotifications(username: string, marker: string, notifications: NewNotification[]) {
  const recipientId = await userIdOf(username);
  await withDatabase(async (client) => {
    for (const [index, notification] of notifications.entries()) {
      await client.query(`INSERT INTO notifications (recipient_id, kind, profile_user_id, event_key, public_message, read_at, created_at)
        VALUES ($1, 'profile_hidden', $1, $2, $3, CASE WHEN $4 THEN now() END, now() - make_interval(mins => $5))`,
      [recipientId, `e2e-notification:${marker}:${index}`, notification.message, notification.read ?? false,
        notification.minutesAgo ?? index]);
    }
  });
}

/** 回答を対象とする通知（qa_answer_created）を1件作る。`removeNotifications` か、質問と一緒に `removeQuestions` で消える。 */
export async function createAnswerNotification(username: string, marker: string, responseId: string, message: string) {
  const recipientId = await userIdOf(username);
  await withDatabase((client) => client.query(`INSERT INTO notifications (recipient_id, kind, qa_response_id, event_key, public_message)
    VALUES ($1, 'qa_answer_created', $2, $3, $4)`, [recipientId, responseId, `e2e-notification:${marker}:answer`, message]));
}

/** 回答等を管理者による非表示の状態にする。 */
export async function hideResponse(responseId: string) {
  await withDatabase((client) => client.query("UPDATE qa_responses SET forced_hidden_at = now() WHERE id = $1", [responseId]));
}

/** `createNotifications` で作った通知を、すべて既読にする（別のタブで既読にした状態）。 */
export async function markNotificationsRead(marker: string) {
  await withDatabase((client) => client.query("UPDATE notifications SET read_at = now() WHERE event_key LIKE $1 AND read_at IS NULL",
    [`e2e-notification:${marker}:%`]));
}

/** `createNotifications` で作った通知の対象を別の利用者のプロフィールに変え、受信者が対象を見られない状態（not_available）にする。 */
export async function makeNotificationsUnavailable(marker: string, otherUsername: string) {
  const otherId = await userIdOf(otherUsername);
  await withDatabase((client) => client.query("UPDATE notifications SET profile_user_id = $2 WHERE event_key LIKE $1",
    [`e2e-notification:${marker}:%`, otherId]));
}

export async function removeNotifications(marker: string) {
  await withDatabase((client) => client.query("DELETE FROM notifications WHERE event_key LIKE $1", [`e2e-notification:${marker}:%`]));
}

type NewChannelComment = { username: string; body: string; anonymous?: boolean };

/**
 * 利用者が作ったチャンネルを、作成者を `username`、コメントを渡した順に古い順で作る。匿名の書き手には、チャンネル内の記号も確保する。
 * チャンネルの表はアプリ用ロールで行を消せないため、終わったら `retireChannels` で削除済みにする。
 */
export async function createChannel(name: string, username: string, { anonymous = false, hidden = false, comments = [] }: {
  anonymous?: boolean; hidden?: boolean; comments?: NewChannelComment[];
} = {}): Promise<{ channelId: string; commentIds: string[]; aliasOf: (username: string) => string }> {
  const userIds = new Map<string, string>();
  for (const key of new Set([username, ...comments.map((comment) => comment.username)])) userIds.set(key, await userIdOf(key));
  const anonymousUsers = new Set([...(anonymous ? [username] : []),
    ...comments.filter((comment) => comment.anonymous).map((comment) => comment.username)]);
  return withDatabase(async (client) => {
    await client.query("BEGIN");
    const channel = await client.query<{ id: string }>(
      `INSERT INTO channels (creator_id, creator_anonymous, name, name_key, created_at, last_commented_at, forced_hidden_at)
      VALUES ($1, $2, $3, lower($3), now() - interval '1 day', CASE WHEN $4 > 0 THEN now() END, CASE WHEN $5 THEN now() END) RETURNING id`,
      [userIds.get(username), anonymous, name, comments.length, hidden]);
    const channelId = channel.rows[0].id;
    const aliases = new Map<string, string>();
    for (const key of anonymousUsers) {
      const { rows } = await client.query<{ alias: string }>(
        `INSERT INTO channel_aliases (channel_id, user_id, alias)
        VALUES ($1, $2, substr(md5(gen_random_uuid()::text), 1, 4)) RETURNING alias`, [channelId, userIds.get(key)]);
      aliases.set(key, rows[0].alias);
    }
    const commentIds: string[] = [];
    for (const [index, comment] of comments.entries()) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO channel_comments (channel_id, author_id, anonymous, body, created_at)
        VALUES ($1, $2, $3, $4, now() - make_interval(secs => $5)) RETURNING id`,
        [channelId, userIds.get(comment.username), comment.anonymous ?? false, comment.body, comments.length - index]);
      commentIds.push(rows[0].id);
    }
    await client.query("COMMIT");
    return { channelId, commentIds, aliasOf: (key: string) => aliases.get(key)! };
  });
}

/** 名前が `prefix` で始まるチャンネルを削除済みにして一覧から外し、そのチャンネルの通知・通報案件を消す。 */
export async function retireChannels(prefix: string) {
  await withDatabase(async (client) => {
    const ids = "SELECT id FROM channels WHERE left(name, length($1)) = $1 AND builtin_code IS NULL";
    await client.query(`DELETE FROM notifications WHERE channel_id IN (${ids})
      OR channel_comment_id IN (SELECT id FROM channel_comments WHERE channel_id IN (${ids}))`, [prefix]);
    const channels = await client.query<{ id: string }>(ids, [prefix]);
    const comments = await client.query<{ id: string }>(`SELECT id FROM channel_comments WHERE channel_id IN (${ids})`, [prefix]);
    for (const { id } of channels.rows) await removeReports(client, "channel_id", id);
    for (const { id } of comments.rows) await removeReports(client, "channel_comment_id", id);
    await client.query(`UPDATE channels SET deleted_at = now() WHERE deleted_at IS NULL AND id IN (${ids})`, [prefix]);
  });
}
