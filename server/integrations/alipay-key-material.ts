import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
const rejected = () => new Error("ALIPAY_KEY_MATERIAL_INVALID");

/** Accept bounded PEM or bare Base64 DER. Never accept private keys in a public-key slot. */
export function readAlipayKey(value: string, kind: "private" | "public"): KeyObject {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 16384) throw rejected();
  const text = value.replace(/^\uFEFF/u, "").trim();
  let body = text;
  let declaredType: "pkcs1" | "pkcs8" | "spki" | null = null;
  if (text.startsWith("-----BEGIN")) {
    const match = /^-----BEGIN ((?:RSA )?(?:PRIVATE|PUBLIC) KEY)-----\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n-----END \1-----$/u.exec(text);
    if (!match || !match[1]?.endsWith(`${kind.toUpperCase()} KEY`)) throw rejected();
    body = match[2]!;
    declaredType = match[1].startsWith("RSA ") ? "pkcs1" : kind === "private" ? "pkcs8" : "spki";
  }
  const raw = body.replace(/[ \t\r\n]/gu, "");
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/u.test(raw)) throw rejected();
  const der = Buffer.from(raw, "base64");
  if (der.toString("base64") !== raw) throw rejected();
  const validate = (key: KeyObject, type: "pkcs1" | "pkcs8" | "spki") => {
    if (key.type !== kind || key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048 ||
      !key.export({ type, format: "der" }).equals(der)) throw rejected();
    return key;
  };
  // OpenSSL can derive a public key from private DER even with an explicit public type.
  // Exact DER round-trip is required to reject wrong-role containers and trailing material.
  if (kind === "private") {
    for (const type of ["pkcs8", "pkcs1"] as const) {
      if (declaredType !== null && declaredType !== type) continue;
      try { return validate(createPrivateKey({ key: der, format: "der", type }), type); } catch { /* Try the next explicit DER container. */ }
    }
  } else {
    for (const type of ["spki", "pkcs1"] as const) {
      if (declaredType !== null && declaredType !== type) continue;
      try { return validate(createPublicKey({ key: der, format: "der", type }), type); } catch { /* Try the next explicit DER container. */ }
    }
  }
  throw rejected();
}
