import { passkey } from "@better-auth/passkey";

/**
 * パスキーのプラグインの設定（TECH-09）。
 *
 * - 端末での本人確認（生体認証・PIN）と、ログインIDの入力なしで使える形式を必須にする（既定はどちらも「推奨」）。
 * - `rpID` と受け付けるオリジンは、アプリの正規URL（`authWebOptions` の `baseURL`）から決まる。
 * - 同じパスキーを2つの利用者に登録できないよう、生成するモデルの `credentialID` を一意にする
 *   （プラグインの既定は索引だけ。一意制約が同じ列の索引を兼ねる）。
 * - 使用回数（`counter`）は符号なし32ビットの値のため、`integer` ではなく `bigint` の列にする。
 */
export function passkeyPlugin() {
  const plugin = passkey({
    rpName: "After School Project",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const { fields } = plugin.schema.passkey;
  return {
    ...plugin,
    schema: {
      passkey: {
        fields: {
          ...fields,
          credentialID: { ...fields.credentialID, index: false, unique: true },
          counter: { ...fields.counter, bigint: true },
        },
      },
    },
  };
}
