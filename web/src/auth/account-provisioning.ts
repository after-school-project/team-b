import { generateRandomString } from "better-auth/crypto";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { account, user } from "../db/auth-schema";
import { communityUsers, identityRecords, profileRevisions, profiles } from "../db/schema";

type Writer = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, "insert">;

export type NewAccount = {
  username: string;
  displayName: string;
  baseRole: "student" | "alumni" | "staff";
  isGraduating: boolean;
  privateRealName: string;
  schoolReference: string;
  verificationNote?: string | null;
  department?: string | null;
  entryYear?: number | null;
  graduationYear?: number | null;
  /** 管理権限は開発担当のコマンドだけが指定する。発行APIは受け付けない。 */
  schoolManager?: boolean;
  appManager?: boolean;
};

/** 発行済みのログインIDが含まれていたこと。トランザクションごと取り消すために投げる。 */
export class UsernameTakenError extends Error {
  constructor(readonly usernames: ReadonlySet<string>) {
    super("発行済みのログインIDが含まれています。");
  }
}

/**
 * 認証アカウント・利用者・本人確認情報・プロフィール（初版）をまとめて作る。発行APIと開発担当のコマンドで共通に使う。
 *
 * 認証ライブラリの登録処理（`signUpEmail`）は1人ごとにハッシュを計算し、書き込みも1人ずつ送る。100人分では、操作者の行を
 * ロックする時間が長くなるため使わず、同じ内容の行を直接作る（一致することは account-issuance.test.ts で確かめる。
 * ライブラリを更新したら、このテストで差を確認する）。公開の自己登録経路は閉じたまま。
 *
 * 同じログインIDの発行が並行した場合は、先の処理の確定を待ってから重複と判定する。互いに待ち合って止まらないよう、
 * ログインIDの順に書き込む。
 */
export async function provisionAccounts(
  tx: Writer,
  accounts: readonly NewAccount[],
  { passwordHash, passwordChangeRequired, now }: { passwordHash: string; passwordChangeRequired: boolean; now: Date },
): Promise<Map<string, string>> {
  const ordered = accounts
    .map((entry) => ({ ...entry, userId: generateRandomString(32, "a-z", "A-Z", "0-9") }))
    .sort((left, right) => left.username < right.username ? -1 : 1);

  const created = await tx.insert(user).values(ordered.map(({ userId, username, displayName }) => ({
    id: userId, name: displayName, email: `${username}@example.invalid`, emailVerified: false,
    username, displayUsername: username, createdAt: now, updatedAt: now,
  }))).onConflictDoNothing().returning({ id: user.id });
  if (created.length !== ordered.length) {
    const createdIds = new Set(created.map(({ id }) => id));
    throw new UsernameTakenError(new Set(
      ordered.filter(({ userId }) => !createdIds.has(userId)).map(({ username }) => username),
    ));
  }

  await tx.insert(account).values(ordered.map(({ userId }) => ({
    id: generateRandomString(32, "a-z", "A-Z", "0-9"), accountId: userId, providerId: "credential", userId,
    password: passwordHash, createdAt: now, updatedAt: now,
  })));
  await tx.insert(communityUsers).values(ordered.map(({ userId, baseRole, isGraduating, schoolManager, appManager }) => ({
    userId, baseRole, isGraduating, schoolManager: schoolManager ?? false, appManager: appManager ?? false,
    eligibilityStatus: "verified" as const, provisioningStatus: "ready" as const, passwordChangeRequired,
  })));
  await tx.insert(identityRecords).values(ordered.map(({ userId, privateRealName, schoolReference, verificationNote }) => ({
    userId, privateRealName, schoolReference, verificationNote,
  })));
  const revisions = await tx.insert(profileRevisions).values(
    ordered.map(({ userId, displayName, department, entryYear, graduationYear }) => ({
      userId, revisionNo: 1, displayName, department, entryYear, graduationYear, createdAt: now,
    })),
  ).returning({ id: profileRevisions.id, userId: profileRevisions.userId });
  await tx.insert(profiles).values(revisions.map(({ id, userId }) => ({ userId, currentRevisionId: id })));

  return new Map(ordered.map(({ username, userId }) => [username, userId]));
}
