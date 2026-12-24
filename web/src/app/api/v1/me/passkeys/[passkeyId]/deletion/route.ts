import { z } from "zod";
import { defineActorApiRoute } from "@/api/route";
import { confirmed, parsePathParams, passkeyId as passkeyIdParam, readJson } from "@/api/request";
import { deletePasskey, requirePasskeyOwner } from "@/auth/passkeys";
import type { LoginSession } from "@/auth/server";

export const runtime = "nodejs";

const deletionInput = z.object({ confirmed });

/** API-COM-05：本人のパスキーを1件削除する（GE-07）。他人のパスキーは、存在しないIDと同じ404にする。 */
export const { GET, HEAD, OPTIONS, POST, PUT, DELETE, PATCH } = defineActorApiRoute<{
  params: Promise<{ passkeyId: string }>;
}, LoginSession>({
  async POST(request, context, { userId }, mutation) {
    const { passkeyId } = parsePathParams(await context.params, { passkeyId: passkeyIdParam });
    await readJson(request, deletionInput);
    return deletePasskey({ userId, passkeyId, request: mutation });
  },
}, (request) => requirePasskeyOwner(request.headers));
