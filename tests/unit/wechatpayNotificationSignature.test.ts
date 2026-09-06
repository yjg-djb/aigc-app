import { constants, createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";

import type { ProviderWebhookRequest } from "../../server/context/payment.ts";
import { createWechatpayNotificationSignatureVerifier } from "../../server/integrations/wechatpay-notification-signature.ts";

// Ephemeral synthetic keys only: no merchant material or persistent key files.
const primary = generateKeyPairSync("rsa", { modulusLength: 2048 });
const rotation = generateKeyPairSync("rsa", { modulusLength: 2048 });
const keyId = "PUB_KEY_ID_3000000001";
const nowMs = Date.parse("2026-09-06T06:00:00.000Z");
const body = Buffer.from('{\n "id": "synthetic-notification", "summary": "合成支付通知"\n}');
const pem = (key: KeyObject) => key.export({ type: "spki", format: "pem" }).toString();
const trustedKey = { keyId, publicKeyPem: pem(primary.publicKey) };
const verifier = () => createWechatpayNotificationSignatureVerifier({ trustedKeys: [trustedKey], now: () => nowMs });
const signatureFailure = { code: "PAYMENT_WEBHOOK_SIGNATURE_INVALID", statusCode: 401, retryable: false };
function request(options: { body?: Buffer; timestamp?: string; nonce?: string; id?: string; key?: KeyObject; padding?: number } = {}): ProviderWebhookRequest {
  const rawBody = options.body ?? body;
  const timestamp = options.timestamp ?? String(nowMs / 1000), nonce = options.nonce ?? "synthetic-nonce";
  const message = Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), rawBody, Buffer.from("\n")]);
  return { provider: "wechatpay", rawBody, headers: {
    "wechatpay-timestamp": timestamp, "wechatpay-nonce": nonce, "wechatpay-serial": options.id ?? keyId,
    "wechatpay-signature": sign("RSA-SHA256", message, { key: options.key ?? primary.privateKey, padding: options.padding ?? constants.RSA_PKCS1_PADDING }).toString("base64"),
  } };
}

describe("WeChat Pay APIv3 notification signature boundary", () => {
  it("verifies exact UTF-8 bytes and returns immutable signature evidence without a payment fact", () => {
    const result = verifier().verifyNotification(request());
    expect(result).toEqual({ provider: "wechatpay", keyId, signedAt: new Date(nowMs).toISOString(), receivedAt: new Date(nowMs).toISOString(), payloadHash: createHash("sha256").update(body).digest("hex"), body: body.toString("utf8") });
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).not.toHaveProperty("status");
    expect(result).not.toHaveProperty("amountMinor");
    expect(result).not.toHaveProperty("signatureVerified");
  });
  it("accepts case-insensitive header names and the explicit supported signature type", () => {
    const input = request();
    const headers = Object.fromEntries(Object.entries(input.headers).map(([name, value]) => [name.toUpperCase(), value]));
    expect(verifier().verifyNotification({ ...input, headers: { ...headers, "Wechatpay-Signature-Type": "WECHATPAY2-SHA256-RSA2048" } }).keyId).toBe(keyId);
  });
  it.each([-300, 300])("accepts the signed freshness boundary %i seconds", offset => {
    expect(verifier().verifyNotification(request({ timestamp: String(nowMs / 1000 + offset) })).signedAt).toBe(new Date(nowMs + offset * 1000).toISOString());
  });
  it.each([-301, 301])("rejects authentic but stale/future notifications %i seconds away", offset => {
    expect(() => verifier().verifyNotification(request({ timestamp: String(nowMs / 1000 + offset) }))).toThrowError(expect.objectContaining(signatureFailure));
  });
  it.each(["0", "01", " 1788674400", "1e9", "1788674400.0", "9007199254740992", "8640000000001"]) ("rejects malformed timestamp %s", timestamp => {
    expect(() => verifier().verifyNotification(request({ timestamp }))).toThrowError(expect.objectContaining(signatureFailure));
  });
  it.each(["", "has space", "line\nbreak", "\t", "中文", "n".repeat(129)])("rejects malformed nonce %j", nonce => {
    expect(() => verifier().verifyNotification(request({ nonce }))).toThrowError(expect.objectContaining(signatureFailure));
  });
  it.each(["wechatpay-timestamp", "wechatpay-nonce", "wechatpay-serial", "wechatpay-signature"]) ("rejects missing/array/ambiguous %s", name => {
    const input = request(), headers = { ...input.headers };
    delete headers[name];
    for (const invalid of [headers, { ...input.headers, [name]: [input.headers[name] as string] }, { ...input.headers, [name.toUpperCase()]: input.headers[name] }]) {
      expect(() => verifier().verifyNotification({ ...input, headers: invalid })).toThrowError(expect.objectContaining(signatureFailure));
    }
  });
  it.each(["", "RSA", "WECHATPAY2-SHA256-RSA2048 ", "HMAC-SHA256"]) ("rejects a different signature type %j", signatureType => {
    const input = request();
    expect(() => verifier().verifyNotification({ ...input, headers: { ...input.headers, "wechatpay-signature-type": signatureType } })).toThrowError(expect.objectContaining(signatureFailure));
  });
  it("rejects duplicate optional signature type headers", () => {
    const input = request();
    expect(() => verifier().verifyNotification({ ...input, headers: { ...input.headers, "wechatpay-signature-type": "WECHATPAY2-SHA256-RSA2048", "Wechatpay-Signature-Type": "WECHATPAY2-SHA256-RSA2048" } })).toThrowError(expect.objectContaining(signatureFailure));
  });
  it("rejects altered/re-serialized body, nonce and timestamp even within the freshness window", () => {
    const input = request();
    for (const changed of [
      { ...input, rawBody: Buffer.from(JSON.stringify(JSON.parse(body.toString("utf8")))) },
      { ...input, rawBody: Buffer.concat([body, Buffer.from(" ")]) },
      { ...input, headers: { ...input.headers, "wechatpay-nonce": "other" } },
      { ...input, headers: { ...input.headers, "wechatpay-timestamp": String(nowMs / 1000 + 1) } },
    ]) expect(() => verifier().verifyNotification(changed)).toThrowError(expect.objectContaining(signatureFailure));
  });
  it("rejects an unknown key id and a known id signed with an unrelated key", () => {
    for (const input of [request({ id: "PUB_KEY_ID_3000000002" }), request({ key: rotation.privateKey })]) {
      expect(() => verifier().verifyNotification(input)).toThrowError(expect.objectContaining(signatureFailure));
    }
  });
  it("selects only the explicitly configured key during rotation, without trying another key", () => {
    const rotationId = "ABC01234";
    const check = createWechatpayNotificationSignatureVerifier({ trustedKeys: [trustedKey, { keyId: rotationId, publicKeyPem: pem(rotation.publicKey) }], now: () => nowMs });
    expect(check.verifyNotification(request({ id: rotationId, key: rotation.privateKey })).keyId).toBe(rotationId);
    expect(() => check.verifyNotification(request({ id: rotationId }))).toThrowError(expect.objectContaining(signatureFailure));
  });
  it("rejects RSA-PSS signatures despite matching key, digest, message and length", () => {
    expect(() => verifier().verifyNotification(request({ padding: constants.RSA_PKCS1_PSS_PADDING }))).toThrowError(expect.objectContaining(signatureFailure));
  });
  it("rejects probe signatures, noncanonical Base64 and truncated signatures", () => {
    const input = request(), original = input.headers["wechatpay-signature"] as string;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const noncanonical = original.slice(0, 341) + alphabet[alphabet.indexOf(original[341]!) + 1] + "==";
    expect(Buffer.from(noncanonical, "base64")).toEqual(Buffer.from(original, "base64"));
    for (const value of ["WECHATPAY/SIGNTEST/" + original, original.slice(0, -2), original + "\n", noncanonical, original.replace(/\+/gu, "-").replace(/\//gu, "_") + " "]) {
      expect(() => verifier().verifyNotification({ ...input, headers: { ...input.headers, "wechatpay-signature": value } })).toThrowError(expect.objectContaining(signatureFailure));
    }
  });
  it("rejects empty/oversized/non-Buffer bodies before cryptography", () => {
    for (const rawBody of [Buffer.alloc(0), Buffer.alloc(1_048_577), "{}" as unknown as Buffer]) {
      expect(() => verifier().verifyNotification({ ...request(), rawBody })).toThrowError(expect.objectContaining({ code: "WECHATPAY_NOTIFICATION_BODY_INVALID" }));
    }
  });
  it("accepts the exact byte limit and preserves a BOM rather than changing signed data", () => {
    const large = Buffer.alloc(1_048_576, 32);
    expect(verifier().verifyNotification(request({ body: large })).body.length).toBe(1_048_576);
    const bom = Buffer.concat([Buffer.from([239, 187, 191]), body]);
    expect(Buffer.from(verifier().verifyNotification(request({ body: bom })).body)).toEqual(bom);
  });
  it("rejects invalid UTF-8 even when the signature is authentic", () => {
    expect(() => verifier().verifyNotification(request({ body: Buffer.from([0xc3, 0x28]) }))).toThrowError(expect.objectContaining({ code: "WECHATPAY_NOTIFICATION_BODY_INVALID" }));
  });
  it("captures the body before a caller-supplied clock can mutate the original buffer", () => {
    const input = request({ body: Buffer.from(body) });
    const check = createWechatpayNotificationSignatureVerifier({ trustedKeys: [trustedKey], now: () => { input.rawBody.fill(0); return nowMs; } });
    expect(check.verifyNotification(input).body).toBe(body.toString("utf8"));
  });
  it("captures trusted configuration and clock when constructing the verifier", () => {
    const keys = [{ ...trustedKey }], options = { trustedKeys: keys, now: () => nowMs };
    const check = createWechatpayNotificationSignatureVerifier(options);
    keys[0]!.publicKeyPem = pem(rotation.publicKey); keys.length = 0; options.now = () => 0;
    expect(check.verifyNotification(request()).keyId).toBe(keyId);
  });
  it.each([NaN, Infinity, -1, 1.5, 8_640_000_000_000_001])("fails closed for invalid clock %s", clock => {
    const check = createWechatpayNotificationSignatureVerifier({ trustedKeys: [trustedKey], now: () => clock });
    expect(() => check.verifyNotification(request())).toThrowError(expect.objectContaining({ code: "WECHATPAY_SIGNATURE_CLOCK_INVALID", statusCode: 503 }));
  });
  it("does not swallow a clock failure", () => {
    const failure = new Error("synthetic clock unavailable");
    const check = createWechatpayNotificationSignatureVerifier({ trustedKeys: [trustedKey], now: () => { throw failure; } });
    expect(() => check.verifyNotification(request())).toThrow(failure);
  });
  it("rejects a timestamp outside the Date range even within clock skew of a valid clock", () => {
    const check = createWechatpayNotificationSignatureVerifier({ trustedKeys: [trustedKey], now: () => 8_640_000_000_000_000 });
    expect(() => check.verifyNotification(request({ timestamp: "8640000000001" }))).toThrowError(expect.objectContaining(signatureFailure));
  });
  it("rejects another provider and invalid headers", () => {
    for (const input of [{ ...request(), provider: "alipay" }, { ...request(), headers: null as unknown as ProviderWebhookRequest["headers"] }]) {
      expect(() => verifier().verifyNotification(input)).toThrowError(expect.objectContaining(signatureFailure));
    }
  });
  it("rejects missing/duplicate/oversized key sets and invalid ids", () => {
    for (const trustedKeys of [[], [trustedKey, trustedKey], Array.from({ length: 17 }, (_, i) => ({ ...trustedKey, keyId: `PUB_KEY_ID_${i}` })), [{ ...trustedKey, keyId: "../key" }]]) {
      expect(() => createWechatpayNotificationSignatureVerifier({ trustedKeys })).toThrowError(expect.objectContaining({ code: "WECHATPAY_SIGNATURE_CONFIG_INVALID" }));
    }
  });
  it("rejects malformed public keys, private keys, weak RSA and non-RSA keys without leaking key material", () => {
    const weak = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    for (const publicKeyPem of ["invalid", "-----BEGIN PUBLIC KEY-----\ninvalid", primary.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), pem(weak.publicKey), pem(ec.publicKey)]) {
      expect(() => createWechatpayNotificationSignatureVerifier({ trustedKeys: [{ keyId, publicKeyPem }] })).toThrowError(expect.objectContaining({ code: "WECHATPAY_SIGNATURE_CONFIG_INVALID", message: "微信支付通知验签配置无效" }));
    }
  });
});
