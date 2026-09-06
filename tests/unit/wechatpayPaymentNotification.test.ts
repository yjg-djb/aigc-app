import { createCipheriv, createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { describe, expect, it } from "vitest";

import type { ProviderWebhookRequest } from "../../server/context/payment.ts";
import { createWechatpayPaymentNotificationVerifier, type WechatpayPaymentNotificationOptions } from "../../server/integrations/wechatpay-payment-notification.ts";

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const secret = randomBytes(32), nowMs = Date.parse("2026-09-06T06:00:00Z");
const merchantId = "1900000001", appId = "wxSyntheticApp1", keyId = "PUB_KEY_ID_3000000001";
const nonce = "nonce0123456", associatedData = "transaction";
const config = (): WechatpayPaymentNotificationOptions => ({
  trustedKeys: [{ keyId, publicKeyPem: rsa.publicKey.export({ type: "spki", format: "pem" }).toString() }],
  apiV3Key: Buffer.from(secret), merchantId, appId, now: () => nowMs,
});
const transaction = () => ({
  mchid: merchantId, appid: appId, out_trade_no: "synthetic_order_1", transaction_id: "4200000000000000000000000001",
  trade_type: "APP", trade_state: "SUCCESS", success_time: "2026-09-06T13:59:00+08:00",
  amount: { total: 1000, payer_total: 800, currency: "CNY", payer_currency: "CNY" },
  payer: { openid: "synthetic-private-identifier" }, bank_type: "SYNTHETIC_BANK", attach: "private business payload",
});
function encrypted(plaintext: Buffer, aad = associatedData) {
  const cipher = createCipheriv("aes-256-gcm", secret, Buffer.from(nonce));
  cipher.setAAD(Buffer.from(aad));
  return { original_type: "transaction", algorithm: "AEAD_AES_256_GCM", nonce, associated_data: aad,
    ciphertext: Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]).toString("base64") };
}
function envelope(value: unknown = transaction()) {
  return { id: "EV-synthetic-1", create_time: "2026-09-06T14:00:00+08:00", event_type: "TRANSACTION.SUCCESS", resource_type: "encrypt-resource", resource: encrypted(Buffer.from(JSON.stringify(value))) };
}
function signed(rawBody: Buffer): ProviderWebhookRequest {
  const timestamp = String(nowMs / 1000), signatureNonce = "independent-signature-nonce";
  return { provider: "wechatpay", rawBody, headers: {
    "wechatpay-timestamp": timestamp, "wechatpay-nonce": signatureNonce, "wechatpay-serial": keyId,
    "wechatpay-signature": sign("RSA-SHA256", Buffer.concat([Buffer.from(`${timestamp}\n${signatureNonce}\n`), rawBody, Buffer.from("\n")]), rsa.privateKey).toString("base64"),
  } };
}
const request = (value: unknown = envelope()) => signed(Buffer.from(JSON.stringify(value)));
const verify = (value: unknown = envelope()) => createWechatpayPaymentNotificationVerifier(config()).verifyNotification(request(value));
const invalid = { code: "WECHATPAY_PAYMENT_NOTIFICATION_INVALID", statusCode: 400 };

describe("authenticated WeChat Pay APP payment notifications", () => {
  it("verifies and decrypts real synthetic ciphertext, retaining order total separately from payer total", () => {
    const input = request(), result = createWechatpayPaymentNotificationVerifier(config()).verifyNotification(input);
    expect(result).toEqual({ provider: "wechatpay", eventId: "EV-synthetic-1", createdAt: "2026-09-06T06:00:00.000Z", merchantId, appId,
      outTradeNo: "synthetic_order_1", transactionId: "4200000000000000000000000001", tradeType: "APP", tradeState: "SUCCESS",
      totalMinor: 1000, payerTotalMinor: 800, currency: "CNY", succeededAt: "2026-09-06T05:59:00.000Z",
      payloadHash: createHash("sha256").update(input.rawBody).digest("hex"), signatureKeyId: keyId });
    expect(Object.isFrozen(result)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/openid|private|SYNTHETIC_BANK|ciphertext|apiV3Key/u);
    expect(result).not.toHaveProperty("providerPaymentId");
    expect(result).not.toHaveProperty("signatureVerified");
  });
  it("always verifies the signature before parsing even a malformed envelope", () => {
    const input = signed(Buffer.from("not json"));
    expect(() => createWechatpayPaymentNotificationVerifier(config()).verifyNotification({ ...input, headers: { ...input.headers, "wechatpay-signature": "untrusted" } })).toThrowError(expect.objectContaining({ code: "PAYMENT_WEBHOOK_SIGNATURE_INVALID" }));
    expect(() => createWechatpayPaymentNotificationVerifier(config()).verifyNotification(input)).toThrowError(expect.objectContaining(invalid));
  });
  it.each([null, [], "string", 12])("rejects an authentic non-object envelope %j", value => {
    expect(() => verify(value)).toThrowError(expect.objectContaining(invalid));
  });
  it.each([
    ["event_type", "REFUND.SUCCESS"], ["resource_type", "plaintext"], ["id", ""], ["id", 123], ["id", "x".repeat(37)], ["resource", null], ["resource", []],
  ])("rejects envelope field %s = %j", (field, value) => {
    expect(() => verify({ ...envelope(), [field as string]: value })).toThrowError(expect.objectContaining(invalid));
  });
  it.each([
    ["algorithm", "AES-256-CBC"], ["original_type", "refund"], ["nonce", "short"], ["nonce", "x".repeat(13)],
    ["associated_data", null], ["associated_data", "x".repeat(17)], ["ciphertext", ""], ["ciphertext", "a".repeat(25)],
    ["ciphertext", Buffer.alloc(16).toString("base64")], ["ciphertext", "!".repeat(24)],
  ])("rejects unsupported or malformed encrypted field %s", (field, value) => {
    const source = envelope();
    expect(() => verify({ ...source, resource: { ...source.resource, [field as string]: value } })).toThrowError(expect.objectContaining(invalid));
  });
  it("accepts missing and empty associated data when ciphertext was authenticated with empty AAD", () => {
    const source = envelope(), resource = encrypted(Buffer.from(JSON.stringify(transaction())), "");
    expect(verify({ ...source, resource }).totalMinor).toBe(1000);
    const withoutAad: Record<string, unknown> = { ...resource }; delete withoutAad.associated_data;
    expect(verify({ ...source, resource: withoutAad }).totalMinor).toBe(1000);
  });
  it.each(["ciphertext", "tag", "nonce", "aad", "key"])("rejects authenticated envelope with altered %s at the GCM boundary", target => {
    const source = envelope(), resource = { ...source.resource }, options = config();
    if (target === "ciphertext" || target === "tag") {
      const bytes = Buffer.from(resource.ciphertext, "base64");
      const position = target === "ciphertext" ? 0 : bytes.length - 1;
      bytes[position] = bytes[position]! ^ 1; resource.ciphertext = bytes.toString("base64");
    } else if (target === "nonce") resource.nonce = "nonce0123457";
    else if (target === "aad") resource.associated_data = "other";
    else options.apiV3Key.fill(0);
    expect(() => createWechatpayPaymentNotificationVerifier(options).verifyNotification(request({ ...source, resource }))).toThrowError(expect.objectContaining({ code: "WECHATPAY_NOTIFICATION_DECRYPTION_FAILED", statusCode: 401 }));
  });
  it("rejects noncanonical Base64 even when it decodes to the same ciphertext", () => {
    const source = envelope();
    expect(() => verify({ ...source, resource: { ...source.resource, ciphertext: source.resource.ciphertext + "\n" } })).toThrowError(expect.objectContaining(invalid));
  });
  it.each([Buffer.from([0xc3, 0x28]), Buffer.from("{broken"), Buffer.from("null"), Buffer.from("[]"), Buffer.from("\ufeff{}")])("rejects authenticated but invalid plaintext %j", bytes => {
    expect(() => verify({ ...envelope(), resource: encrypted(bytes) })).toThrowError(expect.objectContaining(invalid));
  });
  it.each(["mchid", "appid"])("rejects a different %s after successful cryptographic verification", field => {
    expect(() => verify(envelope({ ...transaction(), [field]: "other" }))).toThrowError(expect.objectContaining({ code: "WECHATPAY_NOTIFICATION_MERCHANT_MISMATCH", statusCode: 401 }));
  });
  it.each([
    ["trade_state", "REFUND"], ["trade_state", "NOTPAY"], ["trade_state", "UNKNOWN"], ["trade_type", "JSAPI"],
    ["out_trade_no", ""], ["out_trade_no", "x".repeat(33)], ["out_trade_no", "has space"], ["transaction_id", 123], ["transaction_id", "x".repeat(33)],
  ])("rejects invalid transaction field %s = %j", (field, value) => {
    expect(() => verify(envelope({ ...transaction(), [field as string]: value }))).toThrowError(expect.objectContaining(invalid));
  });
  it.each(["total", "payer_total"])("requires %s to be a nonnegative safe integer number", field => {
    for (const value of ["100", null, true, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const source = transaction();
      expect(() => verify(envelope({ ...source, amount: { ...source.amount, [field]: value } }))).toThrowError(expect.objectContaining(invalid));
    }
  });
  it("rejects overpayment, foreign currency and malformed amount objects", () => {
    const source = transaction();
    for (const amount of [null, [], { ...source.amount, payer_total: 1001 }, { ...source.amount, currency: "USD" }, { ...source.amount, payer_currency: "cny" }]) {
      expect(() => verify(envelope({ ...source, amount }))).toThrowError(expect.objectContaining(invalid));
    }
  });
  it("accepts fully discounted and zero-total transactions without inventing a minimum charge", () => {
    const source = transaction();
    expect(verify(envelope({ ...source, amount: { ...source.amount, payer_total: 0 } }))).toMatchObject({ totalMinor: 1000, payerTotalMinor: 0 });
    expect(verify(envelope({ ...source, amount: { ...source.amount, total: 0, payer_total: 0 } }))).toMatchObject({ totalMinor: 0, payerTotalMinor: 0 });
  });
  it.each(["2026-02-30T05:00:00Z", "2026-13-01T05:00:00Z", "2026-09-06", "2026-09-06T24:00:00Z", "2026-09-06T05:00:60Z", "2026-09-06T05:00:00+24:00", "0000-01-01T00:00:00Z", 123])("rejects malformed calendar timestamp %j", value => {
    expect(() => verify({ ...envelope(), create_time: value })).toThrowError(expect.objectContaining(invalid));
    expect(() => verify(envelope({ ...transaction(), success_time: value }))).toThrowError(expect.objectContaining(invalid));
  });
  it("accepts delayed old events and fractional RFC3339 timestamps", () => {
    const source = transaction();
    const result = verify({ ...envelope({ ...source, success_time: "2024-02-29T01:00:00.123456789Z" }), create_time: "2024-02-29T01:00:01Z" });
    expect(result.succeededAt).toBe("2024-02-29T01:00:00.123Z");
  });
  it("rejects success after event creation and events dated beyond the signature tolerance", () => {
    expect(() => verify(envelope({ ...transaction(), success_time: "2026-09-06T06:00:01Z" }))).toThrowError(expect.objectContaining(invalid));
    expect(() => verify({ ...envelope(), create_time: "2026-09-06T06:05:01Z" })).toThrowError(expect.objectContaining(invalid));
  });
  it("captures API key and merchant/app config before caller mutation", () => {
    const options = { ...config() }, input = request(), checker = createWechatpayPaymentNotificationVerifier(options);
    options.apiV3Key.fill(0); options.merchantId = "other"; options.appId = "other";
    expect(checker.verifyNotification(input)).toMatchObject({ merchantId, appId });
  });
  it("rejects invalid decryption configuration without exposing the supplied key", () => {
    for (const options of [{ ...config(), apiV3Key: Buffer.alloc(31) }, { ...config(), apiV3Key: "x".repeat(32) as unknown as Buffer }, { ...config(), merchantId: "has space" }, { ...config(), appId: "" }]) {
      expect(() => createWechatpayPaymentNotificationVerifier(options)).toThrowError(expect.objectContaining({ code: "WECHATPAY_NOTIFICATION_CONFIG_INVALID", statusCode: 503, message: "微信支付通知解密配置无效" }));
    }
  });
});
