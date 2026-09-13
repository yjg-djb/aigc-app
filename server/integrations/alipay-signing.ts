import { constants, createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { paymentError } from "../context/payment.ts";

export type AlipaySigningFields = Readonly<Record<string, string>>;
/** The remote implementation validates complete Alipay fields, never arbitrary digests. */
export interface AlipaySigningProvider {
  readonly publicKeyPem: string;
  sign(fields: AlipaySigningFields, signal?: AbortSignal): Promise<string>;
  check?(): Promise<void>;
}
export interface AlipaySigningOptions {
  readonly appPrivateKeyPem?: string;
  readonly signingProvider?: AlipaySigningProvider;
}
const invalid = () => paymentError("支付宝签名服务不可用", 503, "ALIPAY_SIGNING_UNAVAILABLE");
export const alipayCanonical = (fields: AlipaySigningFields) => Object.keys(fields).sort().map(name => `${name}=${fields[name]}`).join("&");

export function localAlipaySigning(privatePem: string) {
  try {
    if (typeof privatePem !== "string" || privatePem.length > 16384 || !/^-----BEGIN (?:RSA )?PRIVATE KEY-----\r?\n/u.test(privatePem)) throw invalid();
    const key = createPrivateKey(privatePem);
    if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048) throw invalid();
    const publicKeyPem = createPublicKey(privatePem).export({ type: "spki", format: "pem" }).toString();
    return Object.freeze({ publicKeyPem, sign: (fields: AlipaySigningFields) => sign("RSA-SHA256", Buffer.from(alipayCanonical(fields)), { key, padding: constants.RSA_PKCS1_PADDING }).toString("base64") });
  } catch { throw invalid(); }
}

export function captureAlipaySigning(options: AlipaySigningOptions) {
  try {
    if ((options.appPrivateKeyPem !== undefined) === (options.signingProvider !== undefined)) throw invalid();
    const provider = options.signingProvider ?? localAlipaySigning(options.appPrivateKeyPem!);
    if (typeof provider.sign !== "function" || typeof provider.publicKeyPem !== "string" || provider.publicKeyPem.length > 16384 || !/^-----BEGIN PUBLIC KEY-----\r?\n/u.test(provider.publicKeyPem)) throw invalid();
    const publicKey = createPublicKey(provider.publicKeyPem);
    if (publicKey.asymmetricKeyType !== "rsa" || publicKey.asymmetricKeyDetails?.modulusLength !== 2048) throw invalid();
    const signFields = provider.sign.bind(provider);
    return Object.freeze({ publicKeySha256: createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex"),
      async sign(fields: AlipaySigningFields, signal?: AbortSignal) {
        if (signal?.aborted) throw invalid();
        const captured = Object.freeze({ ...fields });
        const signature = await signFields(captured, signal);
        if (signal?.aborted || typeof signature !== "string" || !/^[A-Za-z0-9+/]{342}==$/u.test(signature) ||
          !verify("RSA-SHA256", Buffer.from(alipayCanonical(captured)), { key: publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(signature, "base64"))) throw invalid();
        return signature;
      } });
  } catch { throw invalid(); }
}
