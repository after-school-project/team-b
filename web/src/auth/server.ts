import "server-only";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { z } from "zod";
import { receiveAuthLog } from "./failure";
import { loginAttempts } from "./login-attempt-limit";
import { loginRateLimit } from "./login-rate-limit";
import { authOptions, type LoginMethod } from "./options";
import { deleteExpiredChallenges } from "./passkey-challenges";
import { authenticationBody, registrationBody, registrationOptionsQuery } from "./passkey-input";
import { passwordLengthError } from "./password-rules";
import { fixedWindowRateLimitStorage } from "./rate-limit-storage";
import { keepSessionOfCurrentPassword, keepSessionOfRegisteredPasskey } from "./sign-in-check";
import { authWebOptions } from "./web-config";

const loginBody = z.strictObject({
  username: z.string().regex(/^[a-z0-9_]{3,30}$/),
  // Zod's min/max count code points. Use the same UTF-16 count as Better Auth and the password change API.
  password: z.string().refine((value) => passwordLengthError(value) === null),
});
const signInPath = "/sign-in/username";
const passkeyPaths = {
  registrationOptions: "/passkey/generate-register-options",
  registration: "/passkey/verify-registration",
  authenticationOptions: "/passkey/generate-authenticate-options",
  authentication: "/passkey/verify-authentication",
} as const;

async function createAuthServer() {
  const webOptions = authWebOptions();
  // Loaded here because the access checks used by the passkey registration read sessions through this module.
  const [{ db }, { authDatabase, authorizeRegistrant }] = await Promise.all([
    import("@/db/client"), import("./passkey-registration"),
  ]);
  const options = authOptions(authDatabase(db));

  /** Allows only an active user who signed in recently to register, and returns the login ID shown by the authenticator. */
  async function authorizeRegistration(context: Parameters<typeof getSessionFromCtx>[0]): Promise<string> {
    const login = await getSessionFromCtx(context);
    if (!login) throw new APIError("UNAUTHORIZED", { code: "AUTH_REQUIRED" });
    return authorizeRegistrant(db, { userId: login.user.id, sessionId: login.session.id });
  }

  return betterAuth({
    ...options,
    ...webOptions,
    rateLimit: {
      ...options.rateLimit,
      customStorage: fixedWindowRateLimitStorage(db),
      customRules: {
        [signInPath]: loginRateLimit,
        // Signing in with a passkey takes both requests. The default limit (100 per 10 seconds) would stop a school first.
        [passkeyPaths.authenticationOptions]: loginRateLimit,
        [passkeyPaths.authentication]: loginRateLimit,
      },
    },
    // SDK database errors may contain SQL parameters with authentication secrets, so nothing may print them:
    // the logger only hands errors to the HTTP entry, and the router rethrows instead of printing (# SERVER_ERROR).
    logger: { level: "error", log: receiveAuthLog },
    onAPIError: { throw: true },
    databaseHooks: {
      session: {
        create: {
          async before(session, context) {
            const loginMethod: LoginMethod = context?.path === passkeyPaths.authentication ? "passkey" : "password";
            return { data: { ...session, loginMethod } };
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        switch (context.path) {
          case passkeyPaths.registrationOptions: {
            const query = registrationOptionsQuery.safeParse(context.query);
            if (!query.success) throw new APIError("BAD_REQUEST");
            const loginId = await authorizeRegistration(context);
            await deleteExpiredChallenges(db);
            // The SDK would show the internal email address on the device. It takes the user name from this field.
            return { context: { query: { name: loginId } } };
          }
          case passkeyPaths.registration: {
            await authorizeRegistration(context);
            const body = registrationBody.safeParse(context.body);
            if (!body.success) throw new APIError("BAD_REQUEST");
            return { context: { body: body.data } };
          }
          case passkeyPaths.authenticationOptions:
            await deleteExpiredChallenges(db);
            return;
          case passkeyPaths.authentication:
            if (!authenticationBody.safeParse(context.body).success) throw new APIError("BAD_REQUEST");
            return;
          case signInPath:
            break;
          default:
            return;
        }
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
        if (!issued) return;
        if (context.path === passkeyPaths.authentication) {
          // The passkey may have been deleted between its verification and this session.
          const kept = await keepSessionOfRegisteredPasskey(db, {
            sessionId: issued.session.id, userId: issued.user.id,
            credentialId: authenticationBody.parse(context.body).response.id,
          });
          if (!kept) throw new APIError("UNAUTHORIZED");
          return;
        }
        if (context.path !== signInPath) return;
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

/** The current session: whose it is, and when and how that user signed in. */
export type LoginSession = { sessionId: string; userId: string; loggedInAt: Date; loginMethod: LoginMethod };

/** Returns the current session for operations that keep only this session or depend on how the user signed in. */
export async function getLoginSession(headers: Headers): Promise<LoginSession | null> {
  const result = await (await getAuthServer()).api.getSession({ headers });
  return result && {
    sessionId: result.session.id, userId: result.user.id, loggedInAt: result.session.createdAt,
    loginMethod: result.session.loginMethod === "passkey" ? "passkey" : "password",
  };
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
