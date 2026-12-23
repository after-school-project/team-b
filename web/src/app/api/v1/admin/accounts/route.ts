import { accountIssueSchema } from "@/admin/account-input";
import { issueAccounts } from "@/admin/account-issuance";
import { defineAdminApiRoute } from "@/api/admin-route";
import { readJson } from "@/api/request";

export const runtime = "nodejs";

/** 各項目を上限まで入力した100人分は、共通の上限（128 KiB）を超えることがある（API設計書 §20）。 */
const maxIssueBytes = 256 * 1024;

/** API-US-07：アカウントの発行（AD-12）。学校管理者だけが、1〜100人をまとめて発行できる。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineAdminApiRoute("school", {
  async POST(request, _context, viewer, input) {
    const body = await readJson(request, accountIssueSchema, { maxBytes: maxIssueBytes });
    const { db } = await import("@/db/client");
    return issueAccounts(db, { actorId: viewer.userId, request: input, body });
  },
});
