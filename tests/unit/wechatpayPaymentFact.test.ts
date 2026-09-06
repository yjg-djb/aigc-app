import { describe, expect, it } from "vitest";
import { normalizeVerifiedPaymentFact } from "../../server/context/payment.ts";
import { createWechatpayPaymentFactVerifier, createWechatpayPaymentReference, parseWechatpayPaymentReference } from "../../server/integrations/wechatpay-payment-fact.ts";
import { createWechatpayNotificationFixture } from "../fixtures/wechatpay-notification.ts";

const paymentId = "98400000-0000-4000-8000-000000000001", merchantId = "1900000001";
const fixture = createWechatpayNotificationFixture(merchantId), verifier = createWechatpayPaymentFactVerifier(fixture.options);
describe("WeChat durable payment references and authenticated facts", () => {
  it("round-trips an immutable local payment reference within the provider order-number length", () => {
    const reference = createWechatpayPaymentReference(merchantId, paymentId);
    expect(reference).toEqual({ merchantId, localPaymentId: paymentId, outTradeNo: "98400000000040008000000000000001", providerPaymentId: "1900000001:98400000000040008000000000000001" });
    expect(parseWechatpayPaymentReference(merchantId, reference.providerPaymentId)).toEqual(reference);
    expect(Object.isFrozen(reference)).toBe(true);
    expect(createWechatpayPaymentReference(merchantId, paymentId)).toEqual(reference);
  });
  it("separates attempts and merchant scopes without using the order id or prepay id", () => {
    const original = createWechatpayPaymentReference(merchantId, paymentId);
    expect(createWechatpayPaymentReference(merchantId, "98400000-0000-4000-8000-000000000002").outTradeNo).not.toBe(original.outTradeNo);
    expect(createWechatpayPaymentReference("1900000002", paymentId).providerPaymentId).not.toBe(original.providerPaymentId);
  });
  it.each(["", "not-uuid", paymentId.toUpperCase().replace("984", "ABC"), paymentId.replace("-4000-", "-0000-"), paymentId.replace("-8000-", "-7000-"), " " + paymentId])("rejects a noncanonical payment id %s", value => {
    expect(() => createWechatpayPaymentReference(merchantId, value)).toThrowError(expect.objectContaining({ code: "WECHATPAY_PAYMENT_REFERENCE_INVALID" }));
  });
  it.each(["", "abc", "1:2", "1".repeat(33)])("rejects invalid merchant scope %s", value => {
    expect(() => createWechatpayPaymentReference(value, paymentId)).toThrowError(expect.objectContaining({ code: "WECHATPAY_PAYMENT_REFERENCE_INVALID" }));
  });
  it.each(["prepay-123", "4200000000000000000000000001", "1900000002:98400000000040008000000000000001", "1900000001:98400000000040008000000000000001:extra", "1900000001:9840000000004000800000000000000A"]) ("refuses another scope or reference representation %s", value => {
    expect(() => parseWechatpayPaymentReference(merchantId, value)).toThrowError(expect.objectContaining({ code: "WECHATPAY_PAYMENT_REFERENCE_INVALID" }));
  });
  it("maps real signed/encrypted data to a fact accepted by the existing payment boundary", () => {
    const reference = createWechatpayPaymentReference(merchantId, paymentId);
    const fact = verifier.verifyWebhook(fixture.request({ outTradeNo: reference.outTradeNo, payerTotalMinor: 8000 }));
    expect(normalizeVerifiedPaymentFact(fact, "wechatpay")).toEqual(fact);
    expect(fact).toMatchObject({ providerPaymentId: reference.providerPaymentId, providerEventId: "1900000001:EV-synthetic-1", amountMinor: 10_000, status: "succeeded", signatureVerified: true,
      metadata: { local_payment_id: paymentId, transaction_id: "4200000000000000000000000001", payer_total_minor: 8000 } });
    expect(Object.isFrozen(fact)).toBe(true); expect(Object.isFrozen(fact.metadata)).toBe(true);
  });
  it("retains provider totals instead of substituting a local expected amount", () => {
    const fact = verifier.verifyWebhook(fixture.request({ outTradeNo: createWechatpayPaymentReference(merchantId, paymentId).outTradeNo, totalMinor: 9999 }));
    expect(fact.amountMinor).toBe(9999);
  });
  it("scopes authenticated notification identities by merchant as well as payment references", () => {
    const otherFixture = createWechatpayNotificationFixture("1900000002"), otherVerifier = createWechatpayPaymentFactVerifier(otherFixture.options);
    const outTradeNo = createWechatpayPaymentReference(merchantId, paymentId).outTradeNo;
    const original = verifier.verifyWebhook(fixture.request({ outTradeNo })), other = otherVerifier.verifyWebhook(otherFixture.request({ outTradeNo }));
    expect(original.providerEventId).not.toBe(other.providerEventId);
    expect(original.providerPaymentId).not.toBe(other.providerPaymentId);
  });
  it("does not produce a fact for a validly signed foreign merchant or foreign order-number strategy", () => {
    const outTradeNo = createWechatpayPaymentReference(merchantId, paymentId).outTradeNo;
    expect(() => verifier.verifyWebhook(fixture.request({ outTradeNo, merchantId: "1900000002" }))).toThrowError(expect.objectContaining({ code: "WECHATPAY_NOTIFICATION_MERCHANT_MISMATCH" }));
    expect(() => verifier.verifyWebhook(fixture.request({ outTradeNo: "foreign_order" }))).toThrowError(expect.objectContaining({ code: "WECHATPAY_PAYMENT_REFERENCE_INVALID" }));
  });
  it("does not accept a fake verified object or a corrupted signature", () => {
    const input = fixture.request({ outTradeNo: createWechatpayPaymentReference(merchantId, paymentId).outTradeNo });
    expect(() => verifier.verifyWebhook({ ...input, headers: { ...input.headers, "wechatpay-signature": "fake" } })).toThrowError(expect.objectContaining({ code: "PAYMENT_WEBHOOK_SIGNATURE_INVALID" }));
  });
  it("rejects runtime non-string references without coercion or TypeError", () => {
    for (const value of [null, undefined, 123]) {
      expect(() => parseWechatpayPaymentReference(value as unknown as string, `${value}:98400000000040008000000000000001`)).toThrowError(expect.objectContaining({ code: "WECHATPAY_PAYMENT_REFERENCE_INVALID" }));
    }
  });
});
