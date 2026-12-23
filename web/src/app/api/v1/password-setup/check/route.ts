import { readJson } from "@/api/request";
import { defineApiRoute } from "@/api/route";
import { checkSetupLink, limitSetupRequests, setupCheckSchema } from "@/auth/password-setup";

export const runtime = "nodejs";

/** API-SET-01：設定用リンクの確認（AU-06）。トークンをURLに残さないよう POST で受け取る。何も変更しない。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineApiRoute({
  async POST(request) {
    await limitSetupRequests(request.headers, "check");
    const { token } = await readJson(request, setupCheckSchema);
    return { data: await checkSetupLink(token) };
  },
});
