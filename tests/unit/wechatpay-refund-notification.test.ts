import { expect, it, vi } from "vitest";
import { createWechatpayRefundNotificationVerifier } from "../../server/integrations/wechatpay-refund-notification.ts";
import { createWechatpayRefundNotificationService } from "../../server/orchestration/wechatpay-refund-notification-service.ts";
import { createWechatpayRefundNotificationFixture } from "../fixtures/wechatpay-refund-notification.ts";

it.each(["SUCCESS", "ABNORMAL", "CLOSED"])("authenticates and decrypts %s with only retained business fields", refund_status => {
  const f = createWechatpayRefundNotificationFixture(), result = createWechatpayRefundNotificationVerifier(f.options).verify(f.request({ refund_status }));
  expect(result).toMatchObject({ status: refund_status, localRefundId: "22345678-1234-4234-8234-123456789abc", refundMinor: 5000, payerRefundMinor: 4000 });
  expect(result).not.toHaveProperty("channel"); expect(JSON.stringify(result)).not.toContain("private destination"); expect(result).not.toHaveProperty("apiV3Key");
});
it.each([
  { mchid: "1900000002" }, { out_trade_no: "unowned" }, { out_refund_no: "unowned" }, { refund_id: "" }, { transaction_id: "" },
  { refund_status: "PROCESSING" }, { success_time: "2026-02-30T00:00:00Z" }, { success_time: "9999-01-01T00:00:00Z" },
  { amount: { total: 10000, refund: 10001, payer_total: 8000, payer_refund: 4000 } },
  { amount: { total: 10000, refund: 5000, payer_total: 3000, payer_refund: 4000 } },
  { amount: { total: 10000, refund: 5000, payer_total: 8000, payer_refund: -1 } },
  { amount: { total: 10000, refund: "5000", payer_total: 8000, payer_refund: 4000 } },
  { amount: { total: 10000, refund: 5000, payer_total: 8000, payer_refund: 4000, currency: "USD" } },
])("rejects malformed or foreign decrypted refund: %j", input => {
  const f = createWechatpayRefundNotificationFixture(); expect(() => createWechatpayRefundNotificationVerifier(f.options).verify(f.request(input))).toThrow();
});
it.each([{ event_type: "TRANSACTION.SUCCESS" }, { event_type: "REFUND.CLOSED" }, { id: "" }, { resource_type: "plaintext" }, { create_time: "invalid" }])("rejects mismatched notification envelope: %j", envelope => {
  const f = createWechatpayRefundNotificationFixture(); expect(() => createWechatpayRefundNotificationVerifier(f.options).verify(f.request({}, envelope))).toThrow();
});
it.each([{ original_type: "transaction" }, { algorithm: "AES-CBC" }, { nonce: "bad" }, { associated_data: null }, { associated_data: "altered" }, { ciphertext: "broken" }])("rejects invalid authenticated resource: %j", resource => {
  const f = createWechatpayRefundNotificationFixture(); expect(() => createWechatpayRefundNotificationVerifier(f.options).verify(f.request({}, {}, resource))).toThrow();
});
it("rejects signature tampering before decrypting or persisting", () => {
  const f = createWechatpayRefundNotificationFixture(), input = f.request(), record = vi.fn(), pending = vi.fn(); input.rawBody[0] = 32;
  const service = createWechatpayRefundNotificationService({ record, pending }, { reconcile: vi.fn() }, f.options);
  expect(() => service.receive(input)).toThrowError(expect.objectContaining({ code: "PAYMENT_WEBHOOK_SIGNATURE_INVALID" })); expect(record).not.toHaveBeenCalled();
});
it("rejects stale signature and a wrong API v3 key", () => {
  const f = createWechatpayRefundNotificationFixture(), raw = f.request().rawBody;
  expect(() => createWechatpayRefundNotificationVerifier(f.options).verify(f.signed(raw, f.now - 301000))).toThrow();
  expect(() => createWechatpayRefundNotificationVerifier({ ...f.options, apiV3Key: Buffer.alloc(32) }).verify(f.signed(raw))).toThrowError(expect.objectContaining({ code: "WECHATPAY_NOTIFICATION_DECRYPTION_FAILED" }));
});
it("captures configured decryption key before caller mutation", () => {
  const f = createWechatpayRefundNotificationFixture(), request = f.request(), verifier = createWechatpayRefundNotificationVerifier(f.options);
  f.options.apiV3Key.fill(0); expect(verifier.verify(request).status).toBe("SUCCESS");
});
it("propagates storage failure without querying or acknowledging completion", async () => {
  const f = createWechatpayRefundNotificationFixture(), reconcile = vi.fn(), record = vi.fn(async () => { throw new Error("Synthetic inbox unavailable"); });
  const service = createWechatpayRefundNotificationService({ record, pending: vi.fn() }, { reconcile }, f.options);
  await expect(service.receive(f.request())).rejects.toThrow("Synthetic inbox unavailable"); expect(reconcile).not.toHaveBeenCalled();
});
