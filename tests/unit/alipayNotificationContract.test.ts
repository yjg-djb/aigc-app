import { constants, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAlipayPaymentNotificationVerifier } from "../../server/integrations/alipay-payment-notification.ts";
import { alipayAppKeys, alipayInput, alipayNow, alipayVerifierOptions } from "../fixtures/alipay-app.ts";
import { alipayNotification, alipayNotificationFields } from "../fixtures/alipay-notification.ts";

const verifier = createAlipayPaymentNotificationVerifier(alipayVerifierOptions());
const check = (overrides: Record<string, string> = {}) => verifier.verifyWebhook(alipayNotification(alipayNotificationFields(overrides)));
describe("Alipay authenticated asynchronous success", () => {
  it("binds the configured app/seller/payment, integer total and original payment time with no buyer data", () => {
    const fact = check({ buyer_id: "private-buyer", buyer_logon_id: "private@example.test", buyer_pay_amount: "1.00", receipt_amount: "10.00" });
    expect(fact).toMatchObject({ provider: "alipay", providerPaymentId: "2021000000000001:2088000000000001:98400000000040008000000000000001", status: "succeeded", amountMinor: 1234, currency: "CNY", occurredAt: "2026-09-06T15:58:00.000Z", signatureVerified: true, verificationMethod: "webhook_signature", failureCode: null });
    expect(fact.metadata.local_payment_id).toBe(alipayInput().localPaymentId);
    expect(JSON.stringify(fact)).not.toMatch(/private-buyer|private@example|合成订单|buyer_pay_amount|receipt_amount/u);
    expect(Object.isFrozen(fact)).toBe(true); expect(Object.isFrozen(fact.metadata)).toBe(true);
  });
  it.each([["1", 100], ["1.2", 120], ["0.01", 1], ["100000000.00", 10000000000]])("reads amount %s without floating point rounding", (amount, expected) => { expect(check({ total_amount: String(amount) }).amountMinor).toBe(expected); });
  it("accepts TRADE_FINISHED but keeps the original payment time", () => { expect(check({ trade_status: "TRADE_FINISHED" })).toMatchObject({ status: "succeeded", occurredAt: "2026-09-06T15:58:00.000Z" }); });
  it("allows day-late retry without a short freshness cutoff", () => { const late = createAlipayPaymentNotificationVerifier({ ...alipayVerifierOptions(), now: () => alipayNow + 86400000 }); expect(late.verifyWebhook(alipayNotification()).status).toBe("succeeded"); });
  it("deduplicates equivalent form order, percent encoding, retry time and decimal representations", () => {
    const original = alipayNotification(), reordered = { ...original, rawBody: Buffer.from(original.rawBody.toString().split("&").reverse().join("&").replaceAll("+", "%20")) };
    const first = verifier.verifyWebhook(original), second = verifier.verifyWebhook(reordered);
    expect(first.providerEventId).toBe(second.providerEventId); expect(first.payloadHash).not.toBe(second.payloadHash);
    expect(check({ total_amount: "12.3" }).providerEventId).toBe(check({ total_amount: "12.30", notify_time: "2026-09-06 23:59:01" }).providerEventId);
  });
  it.each(["total_amount", "trade_no", "out_trade_no", "trade_status", "gmt_payment"])("does not silently deduplicate changed signed financial field %s", name => {
    const changes: Record<string, string> = { total_amount: "12.35", trade_no: "2026090622001400000000000002", out_trade_no: "98400000000040008000000000000002", trade_status: "TRADE_FINISHED", gmt_payment: "2026-09-06 23:58:01" };
    expect(check({ [name]: changes[name]! }).providerEventId).not.toBe(check().providerEventId);
  });
  it("does not decode signed passback values twice", () => { expect(check({ passback_params: "%E4%B8%AD%26key%3Dvalue%25" }).status).toBe("succeeded"); });
  it("captures immutable trusted merchant/key configuration", () => {
    const options = alipayVerifierOptions(), captured = createAlipayPaymentNotificationVerifier(options);
    options.appId = "2021000000000002"; options.alipayPublicKeyPem = "bad";
    expect(captured.verifyWebhook(alipayNotification()).status).toBe("succeeded");
  });
  it.each(["app_id", "seller_id", "auth_app_id"])("rejects a valid signature for the wrong %s", name => {
    expect(() => check({ [name]: "2088000000000002" })).toThrowError(expect.objectContaining({ code: "ALIPAY_NOTIFICATION_MERCHANT_MISMATCH" }));
  });
  it.each(["WAIT_BUYER_PAY", "TRADE_CLOSED", "PENDING", ""])("requires query rather than producing a financial failure for %s", status => {
    expect(() => check({ trade_status: status })).toThrowError(expect.objectContaining({ code: "ALIPAY_NOTIFICATION_QUERY_REQUIRED" }));
  });
  it.each(["out_biz_no", "gmt_refund", "refund_fee", "send_back_fee"])("does not treat a refund/split field %s as a new success even when empty", name => {
    expect(() => check({ [name]: "" })).toThrowError(expect.objectContaining({ code: "ALIPAY_NOTIFICATION_QUERY_REQUIRED" }));
  });
  it.each(["0", "-1", "+1", "01.00", "1e2", "1.234", " 1.00", "NaN", "100000000.01", "9999999999", ""])("rejects malformed/out-of-policy money %s", amount => { expect(() => check({ total_amount: amount })).toThrow(); });
  it.each([
    ["notify_type", "refund"], ["notify_id", "a:b"], ["notify_id", "a".repeat(65)], ["trade_no", "not-a-trade"], ["out_trade_no", "98400000000000008000000000000001"],
    ["out_trade_no", "98400000000040000000000000000001"], ["out_trade_no", "98400000-0000-4000-8000-000000000001"], ["charset", "gbk"], ["sign_type", "RSA"], ["alipay_cert_sn", "certificate"],
    ["gmt_payment", "2026-02-30 23:58:00"], ["gmt_payment", "2026-09-06 24:58:00"], ["gmt_payment", "2026-09-06T15:58:00Z"], ["gmt_payment", ""],
    ["gmt_payment", "2026-09-07 00:00:00"], ["gmt_create", "2026-09-06 23:58:01"], ["notify_time", "2026-09-07 00:05:00"], ["subject", "safe&total_amount=1.00"],
  ])("rejects invalid signed %s=%s", (name, value) => { expect(() => check({ [name]: value })).toThrow(); });
  it.each(["%", "%GG", "%FF", "%C0%AF", "%ED%A0%80", "%00"])("rejects invalid encoded form data %s", value => {
    const request = alipayNotification(); expect(() => verifier.verifyWebhook({ ...request, rawBody: Buffer.concat([request.rawBody, Buffer.from(`&extra=${value}`)]) })).toThrow();
  });
  it.each(["&app_id=other", "&%61pp_id=other", "&%73ign=x", "&empty", "&=empty", "&", "&bad-name=x"])("rejects duplicate or malformed field %s before verification", suffix => {
    const request = alipayNotification(); expect(() => verifier.verifyWebhook({ ...request, rawBody: Buffer.concat([request.rawBody, Buffer.from(suffix)]) })).toThrow();
  });
  it("rejects invalid raw UTF-8, oversized body and excessive field count", () => {
    const request = alipayNotification();
    for (const rawBody of [Buffer.from([0xff]), Buffer.alloc(65537, 97), Buffer.from(Array.from({ length: 129 }, (_, i) => `k${i}=v`).join("&"))]) expect(() => verifier.verifyWebhook({ ...request, rawBody })).toThrow();
  });
  it.each([undefined, ["application/x-www-form-urlencoded"], "application/json", "application/x-www-form-urlencoded; charset=gbk", "application/x-www-form-urlencoded; charset=utf-8; charset=gbk"])("rejects unsupported/ambiguous content type %s", contentType => {
    expect(() => verifier.verifyWebhook({ ...alipayNotification(), headers: { "content-type": contentType } })).toThrow();
  });
  it("rejects conflicting header casing and wrong provider", () => {
    const request = alipayNotification(); expect(() => verifier.verifyWebhook({ ...request, headers: { ...request.headers, "Content-Type": "application/x-www-form-urlencoded" } })).toThrow();
    expect(() => verifier.verifyWebhook({ ...request, provider: "wechatpay" })).toThrow();
  });
  it("rejects app-key signatures, PSS padding and unsigned amount edits", () => {
    for (const request of [alipayNotification(alipayNotificationFields(), alipayAppKeys.privateKey), alipayNotification(alipayNotificationFields(), undefined, constants.RSA_PKCS1_PSS_PADDING)]) expect(() => verifier.verifyWebhook(request)).toThrowError(expect.objectContaining({ code: "ALIPAY_NOTIFICATION_SIGNATURE_INVALID" }));
    const request = alipayNotification(); expect(() => verifier.verifyWebhook({ ...request, rawBody: Buffer.from(request.rawBody.toString().replace("12.34", "99.99")) })).toThrowError(expect.objectContaining({ code: "ALIPAY_NOTIFICATION_SIGNATURE_INVALID" }));
  });
  it("rejects missing or noncanonical base64 signature", () => {
    const request = alipayNotification(), params = new URLSearchParams(request.rawBody.toString()); params.delete("sign");
    expect(() => verifier.verifyWebhook({ ...request, rawBody: Buffer.from(params.toString()) })).toThrow();
    params.set("sign", "A".repeat(341) + "B=="); expect(() => verifier.verifyWebhook({ ...request, rawBody: Buffer.from(params.toString()) })).toThrow();
  });
  it.each(["invalid", alipayAppKeys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "pem" }).toString()])("rejects invalid public key configuration", alipayPublicKeyPem => { expect(() => createAlipayPaymentNotificationVerifier({ ...alipayVerifierOptions(), alipayPublicKeyPem })).toThrow(); });
  it("rejects invalid injected clock", () => { expect(() => createAlipayPaymentNotificationVerifier({ ...alipayVerifierOptions(), now: () => NaN }).verifyWebhook(alipayNotification())).toThrowError(expect.objectContaining({ code: "ALIPAY_NOTIFICATION_CLOCK_INVALID" })); });
});
