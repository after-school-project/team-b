import { readJson } from "@/api/request";
import { defineApiRoute } from "@/api/route";
import { limitSetupRequests, passwordSetupSchema, setUpPassword } from "@/auth/password-setup";

export const runtime = "nodejs";

/** API-SET-02：設定用リンクによるパスワードの設定（AU-06）。未ログインで使える。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineApiRoute({
  async POST(request, _context, input) {
    await limitSetupRequests(request.headers, "set");
    const { token, newPassword } = await readJson(request, passwordSetupSchema);
    return setUpPassword({ request: input, token, newPassword });
  },
});
