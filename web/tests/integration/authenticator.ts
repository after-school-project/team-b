import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

/**
 * DB結合テスト用の、ソフトウェアで動くパスキーの認証器（ES256、attestation は none）。
 * 端末とブラウザーが作る応答を組み立てる。`origin`・`userVerified` などを変えて、拒否される応答も作る。
 */

type Ceremony = {
  origin: string;
  rpId: string;
  challenge: string;
  /** 端末での本人確認（生体認証・PIN）を済ませたか。 */
  userVerified?: boolean;
};

const base64url = (value: Uint8Array | string) => Buffer.from(value).toString("base64url");
const sha256 = (value: Uint8Array | string) => createHash("sha256").update(value).digest();

/** CBOR のバイト列（長さは16ビットで表せる範囲だけを扱う）。 */
function cborBytes(value: Uint8Array): Buffer {
  const header = value.length < 256 ? [0x58, value.length] : [0x59, value.length >> 8, value.length & 0xff];
  return Buffer.concat([Buffer.from(header), value]);
}

function cborText(value: string): Buffer {
  return Buffer.concat([Buffer.from([0x60 + value.length]), Buffer.from(value)]);
}

function clientData(type: "webauthn.create" | "webauthn.get", { challenge, origin }: Ceremony): Buffer {
  return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
}

export class SoftwareAuthenticator {
  readonly id = base64url(randomBytes(32));
  readonly publicKey: KeyObject;
  counter = 0;
  private readonly privateKey: KeyObject;

  constructor() {
    ({ publicKey: this.publicKey, privateKey: this.privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" }));
  }

  private authenticatorData({ rpId, userVerified = true }: Ceremony, attested?: Buffer): Buffer {
    const flags = 0x01 | (userVerified ? 0x04 : 0) | (attested ? 0x40 : 0);
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), counter, attested ?? Buffer.alloc(0)]);
  }

  /** `navigator.credentials.create` の結果。 */
  register(ceremony: Ceremony) {
    const { x, y } = this.publicKey.export({ format: "jwk" });
    const coseKey = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]), cborBytes(Buffer.from(x!, "base64url")),
      Buffer.from([0x22]), cborBytes(Buffer.from(y!, "base64url")),
    ]);
    const id = Buffer.from(this.id, "base64url");
    const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, coseKey]);
    const attestationObject = Buffer.concat([
      Buffer.from([0xa3]), cborText("fmt"), cborText("none"), cborText("attStmt"), Buffer.from([0xa0]),
      cborText("authData"), cborBytes(this.authenticatorData(ceremony, attested)),
    ]);
    return {
      id: this.id, rawId: this.id, type: "public-key", authenticatorAttachment: "platform",
      response: {
        clientDataJSON: base64url(clientData("webauthn.create", ceremony)),
        attestationObject: base64url(attestationObject), transports: ["internal", "hybrid"],
      },
    };
  }

  /** `navigator.credentials.get` の結果。 */
  authenticate(ceremony: Ceremony) {
    this.counter += 1;
    const client = clientData("webauthn.get", ceremony);
    const authenticatorData = this.authenticatorData(ceremony);
    return {
      id: this.id, rawId: this.id, type: "public-key", authenticatorAttachment: "platform",
      response: {
        clientDataJSON: base64url(client), authenticatorData: base64url(authenticatorData),
        signature: base64url(sign("sha256", Buffer.concat([authenticatorData, sha256(client)]), this.privateKey)),
        userHandle: base64url(randomBytes(32)),
      },
    };
  }
}
