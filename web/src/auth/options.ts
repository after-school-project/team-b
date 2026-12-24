import type { BetterAuthOptions } from "better-auth";
import { username } from "better-auth/plugins/username";
import { passkeyPlugin } from "./passkey-plugin";
import { recentLoginSeconds } from "./passkey-rules";
import { passwordMaxLength, passwordMinLength } from "./password-rules";

/** セッションを作ったログイン方法。記録のないセッション（列の追加より前のもの）はパスワードとして扱う。 */
export const loginMethods = ["password", "passkey"] as const;
export type LoginMethod = (typeof loginMethods)[number];

export function authOptions(database: BetterAuthOptions["database"]) {
  return {
    database,
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: false,
      autoSignIn: false,
      minPasswordLength: passwordMinLength,
      maxPasswordLength: passwordMaxLength,
    },
    plugins: [
      username({
        usernameValidator: (value) => /^[a-z0-9_]+$/.test(value),
        minUsernameLength: 3,
        maxUsernameLength: 30,
      }),
      passkeyPlugin(),
    ],
    rateLimit: { enabled: true, storage: "database" },
    session: {
      expiresIn: 8 * 60 * 60,
      disableSessionRefresh: true,
      // パスキーの登録を受け付ける、ログインからの時間。
      freshAge: recentLoginSeconds,
      cookieCache: { enabled: false },
      additionalFields: {
        // サーバーが記録する（server.ts）。要求からは指定できない。
        loginMethod: { type: [...loginMethods], required: false, input: false },
      },
    },
    telemetry: { enabled: false },
  } satisfies BetterAuthOptions;
}
