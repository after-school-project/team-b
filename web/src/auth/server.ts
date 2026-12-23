import "server-only";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { z } from "zod";
import * as schema from "@/db/auth-schema";
import { receiveAuthLog } from "./failure";
import { loginAttempts } from "./login-attempt-limit";
import { loginRateLimit } from "./login-rate-limit";
import { authOptions } from "./options";
import { passwordLengthError } from "./password-rules";
import { fixedWindowRateLimitStorage } from "./rate-limit-storage";
import { keepSessionOfCurrentPassword } from "./sign-in-check";
import { authWebOptions } from "./web-config";

const loginBody = z.strictObject({
  username: z.string().regex(/^[a-z0-9_]{3,30}$/),
  // Zod's min/max count code points. Use the same UTF-16 count as Better Auth and the password change API.
  password: z.string().refine((value) => passwordLengthError(value) === null),
});
const signInPath = "/sign-in/username";

async function createAuthServer() {
  const webOptions = authWebOptions();
  const { db } = await import("@/db/client");
  const options = authOptions(drizzleAdapter(db, { provider: "pg", schema }));

  return betterAuth({
    ...options,
    ...webOptions,
    rateLimit: {
      ...options.rateLimit,
      customStorage: fixedWindowRateLimitStorage(db),
      customRules: {
        [signInPath]: loginRateLimit,
      },
    },
    // SDK database errors may contain SQL parameters with authentication secrets, so nothing may print them:
    // the logger only hands errors to the HTTP entry, and the router rethrows instead of printing (# SERVER_ERROR).
    logger: { level: "error", log: receiveAuthLog },
    onAPIError: { throw: true },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (context.path !== signInPath) return;
        const body = loginBody.safeParse(context.body);
        if (!body.success) throw new APIError("BAD_REQUEST");
        // Reserve an attempt before the password is verified, for issued and unknown login IDs alike.
        const retryAfter = await loginAttempts(db, context.context.secret, body.data.username).reserve();
        if (retryAfter !== null) {
          throw new APIError("TOO_MANY_REQUESTS", undefined, { "Retry-After": String(retryAfter) });
        }
      }),
      after: createAuthMiddleware(async (context) => {
        const issued = context.context.newSession;
        if (context.path !== signInPath || !issued) return;
        const { username, password } = loginBody.parse(context.body);
        // The password may have been changed between its verification and this session. Answer like a wrong password.
        const kept = await keepSessionOfCurrentPassword(db, {
          sessionId: issued.session.id, userId: issued.user.id, password,
        });
        if (!kept) throw new APIError("UNAUTHORIZED");
        await loginAttempts(db, context.context.secret, username).clear();
      }),
    },
  });
}

let authServer: ReturnType<typeof createAuthServer> | undefined;

export async function getAuthServer() {
  authServer ??= createAuthServer().catch((error: unknown) => {
    authServer = undefined;
    throw error;
  });
  return authServer;
}

export type AuthSession = {
  session: { expiresAt: Date };
  user: { id: string };
};

/** The server secret that Better Auth resolved from the environment. Never log or return it. */
export async function getAuthSecret(): Promise<string> {
  return (await (await getAuthServer()).$context).secret;
}

/** Returns the IDs of the current session and its user, for operations that keep only this session. */
export async function getAuthSessionIds(headers: Headers): Promise<{ sessionId: string; userId: string } | null> {
  const result = await (await getAuthServer()).api.getSession({ headers });
  return result && { sessionId: result.session.id, userId: result.user.id };
}

/** Returns the current DB-backed authentication session for the incoming request. */
export async function getAuthSession(headers: Headers): Promise<AuthSession | null> {
  const auth = await getAuthServer();
  const result = await auth.api.getSession({ headers });
  if (!result) return null;
  return {
    session: { expiresAt: result.session.expiresAt },
    user: { id: result.user.id },
  };
}
