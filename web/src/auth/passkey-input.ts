import { z } from "zod";
import { passkeyName } from "@/api/request";

/**
 * パスキーの認証経路（API-AUTH-04・05・07）の入力。ブラウザーが作る値のうち、検証と保存に使う項目の形と長さを確かめる。
 * 使わない項目（`clientExtensionResults` など）は、`response` の中にあるものだけを無視する。
 */

const encoded = (maxLength: number) => z.string().regex(/^[A-Za-z0-9_-]+$/).max(maxLength);
/** 識別子は1023バイトまで（WebAuthn の仕様）。base64url で1364文字。 */
const credentialId = encoded(1364);
const credential = { id: credentialId, rawId: credentialId, type: z.literal("public-key") };

/** 公式クライアントが付ける `name` だけを受け付ける。値は使わず、端末に示す名前には常にログインIDを渡す（server.ts）。 */
export const registrationOptionsQuery = z.strictObject({ name: z.string().optional() }).optional();

/** 登録と同時にセッションを作る指定（`createSession`）など、ほかの項目は受け付けない。 */
export const registrationBody = z.strictObject({
  name: passkeyName,
  response: z.looseObject({
    ...credential,
    response: z.looseObject({
      clientDataJSON: encoded(8_192),
      attestationObject: encoded(65_536),
      transports: z.array(z.string().regex(/^[a-z-]{1,32}$/)).max(10).optional(),
    }),
  }),
});

export const authenticationBody = z.strictObject({
  response: z.looseObject({
    ...credential,
    response: z.looseObject({
      clientDataJSON: encoded(8_192),
      authenticatorData: encoded(8_192),
      signature: encoded(8_192),
      userHandle: encoded(256).nullish(),
    }),
  }),
});
