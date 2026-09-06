import { constants, generateKeyPairSync, randomUUID, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createWechatpayAppActionSigner } from "../../server/integrations/wechatpay-app-action.ts";
import { createWechatpayAppOrderExchange } from "../../server/integrations/wechatpay-app-order-exchange.ts";
import { createWechatpayAppActionService } from "../../server/orchestration/wechatpay-app-action-service.ts";
import { createWechatpayQueryFixture } from "../fixtures/wechatpay-query.ts";

async function setup() {
  const fixture = createWechatpayQueryFixture(), request = { localPaymentId: randomUUID(), orderId: randomUUID(), orderNo: "WX-synthetic",
    provider: "wechatpay", amountMinor: 10000, currency: "CNY", expiresAt: new Date(fixture.now + 1800000).toISOString(), idempotencyKey: randomUUID() };
  const options = { ...fixture.options, notifyUrl: "https://merchant.example.test/notify", transport: async () => fixture.response({ prepay_id: "synthetic-prepay" }) };
  const receipt = await createWechatpayAppOrderExchange(options).prepareExchange(request, "Synthetic order").execute();
  return { fixture, request, options, receipt };
}
describe("WeChat APP handoff signature", () => {
  it("independently verifies the v3 four-line RSA message and exact SDK parameter projection", async () => {
    const s = await setup(), action = createWechatpayAppActionSigner(s.options).issue(s.receipt)!;
    const p = action.parameters, bytes = Buffer.from(`${p.appId}\n${p.timeStamp}\n${p.nonceStr}\n${p.prepayId}\n`);
    expect(verify("RSA-SHA256", bytes, { key: s.fixture.merchantPublicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(p.sign, "base64"))).toBe(true);
    expect(verify("RSA-SHA256", Buffer.from(`${p.appId}\n${p.timeStamp}\n${p.nonceStr}\nprepay_id=${p.prepayId}\n`), s.fixture.merchantPublicKey, Buffer.from(p.sign, "base64"))).toBe(false);
    expect(Object.keys(p).sort()).toEqual(["appId", "nonceStr", "packageValue", "partnerId", "prepayId", "sign", "timeStamp"]);
    expect(p).toMatchObject({ appId: s.options.appId, partnerId: s.options.merchantId, prepayId: "synthetic-prepay", packageValue: "Sign=WXPay", timeStamp: String(Math.floor(s.fixture.now / 1000)) });
    expect(p.sign).toHaveLength(344); expect(p.nonceStr).toHaveLength(32);
    expect(action).toMatchObject({ version: 1, type: "wechatpay_app", localPaymentId: s.request.localPaymentId, orderId: s.request.orderId });
    expect(Date.parse(action.expiresAt) - Date.parse(action.issuedAt)).toBe(60000);
    expect(JSON.stringify(action)).not.toMatch(/PRIVATE KEY|contextHash|commandHash|responseBodySha256|signatureKeyId|Authorization/u);
    expect(Object.isFrozen(action)).toBe(true); expect(Object.isFrozen(p)).toBe(true);
  });
  it("refreshes only the handoff nonce and signature, retaining the original prepay ID and deadline cap", async () => {
    const s = await setup(), signer = createWechatpayAppActionSigner(s.options), first = signer.issue(s.receipt)!, second = signer.issue(s.receipt)!;
    expect(first.parameters.nonceStr).not.toBe(second.parameters.nonceStr); expect(first.parameters.sign).not.toBe(second.parameters.sign);
    expect(first.parameters.prepayId).toBe(second.parameters.prepayId); expect(first.expiresAt).toBe(second.expiresAt);
  });
  it("caps the local handoff lifetime at the stored prepay expiry without renewing it", async () => {
    const s = await setup(), receipt = { ...s.receipt, expiresAt: new Date(s.fixture.now + 15000).toISOString() };
    expect(createWechatpayAppActionSigner(s.options).issue(receipt)!.expiresAt).toBe(receipt.expiresAt);
  });
  it.each([0, 4999, -1])("withholds receipts with %i milliseconds left", async remaining => {
    const s = await setup(), now = Date.parse(s.receipt.expiresAt) - remaining;
    const nonce = vi.fn(() => "1".repeat(32));
    expect(createWechatpayAppActionSigner({ ...s.options, now: () => now, nonce }).issue(s.receipt)).toBeNull(); expect(nonce).not.toHaveBeenCalled();
  });
  it("rechecks the deadline after injected nonce generation without leaking a stale signature", async () => {
    const s = await setup(); let now = s.fixture.now;
    const signer = createWechatpayAppActionSigner({ ...s.options, now: () => now, nonce: () => { now += 56000; return "1".repeat(32); } });
    expect(signer.issue(s.receipt)).toBeNull();
  });
  it("captures the merchant key/config and receipt before callbacks can mutate their inputs", async () => {
    const s = await setup(), receipt = { ...structuredClone(s.receipt) };
    const options = { ...s.options, nonce: () => { receipt.prepayId = "changed"; return "1".repeat(32); } };
    const signer = createWechatpayAppActionSigner(options); options.appId = "changed"; options.merchantPrivateKeyPem = "changed";
    const p = signer.issue(receipt)!.parameters;
    expect(p.appId).toBe(s.options.appId); expect(p.prepayId).toBe("synthetic-prepay");
  });
  it.each([NaN, -1, 10_000_000_000_000, 1.5])("rejects an invalid server signing clock %s", async now => {
    const s = await setup(); expect(() => createWechatpayAppActionSigner({ ...s.options, now: () => now }).issue(s.receipt)).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ACTION_CLOCK_INVALID" }));
  });
  it("rejects clock rollback during signing", async () => {
    const s = await setup(); let now = s.fixture.now;
    expect(() => createWechatpayAppActionSigner({ ...s.options, now: () => now, nonce: () => { now--; return "1".repeat(32); } }).issue(s.receipt)).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ACTION_CLOCK_INVALID" }));
  });
  it.each(["", "a".repeat(33), "bad\nnonce123456789", "短随机字符串不适用于接口"]) ("rejects nonce injection/invalid encoding %s", async nonce => {
    const s = await setup(); expect(() => createWechatpayAppActionSigner({ ...s.options, nonce: () => nonce }).issue(s.receipt)).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ACTION_CONFIG_INVALID" }));
  });
  it.each(["foreign-merchant", "foreign-reference", "foreign-request", "amount", "currency", "prepay-injection", "association", "hash", "extended-expiry"])("rejects malformed or wrongly associated receipt: %s", async kind => {
    const s = await setup(), receipt = structuredClone(s.receipt);
    const changed = kind === "foreign-merchant" ? { ...receipt, reference: { ...receipt.reference, merchantId: "1900000002" } }
      : kind === "foreign-reference" ? { ...receipt, reference: { ...receipt.reference, providerPaymentId: "1900000001:bad" } }
      : kind === "foreign-request" ? { ...receipt, request: { ...receipt.request, localPaymentId: randomUUID() } }
      : kind === "amount" ? { ...receipt, request: { ...receipt.request, amountMinor: 0 } }
      : kind === "currency" ? { ...receipt, request: { ...receipt.request, currency: "USD" } }
      : kind === "prepay-injection" ? { ...receipt, prepayId: "abc\nevil" }
      : kind === "association" ? { ...receipt, association: "not-authenticated" as typeof receipt.association }
      : kind === "hash" ? { ...receipt, requestBodySha256: "invalid" }
      : { ...receipt, expiresAt: new Date(Date.parse(receipt.request.expiresAt!) + 1).toISOString() };
    expect(() => createWechatpayAppActionSigner(s.options).issue(changed)).toThrow();
  });
  it.each(["", "not a key", "public", "weak-rsa", "ec"])("rejects invalid or unsupported signing key: %s", async kind => {
    const s = await setup(), pem = kind === "public" ? s.fixture.merchantPublicKey.export({ type: "spki", format: "pem" }).toString()
      : kind === "weak-rsa" ? generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString()
      : kind === "ec" ? generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString() : kind;
    expect(() => createWechatpayAppActionSigner({ ...s.options, merchantPrivateKeyPem: pem })).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ACTION_CONFIG_INVALID" }));
  });
  it("uses only the locked repository receipt and returns no action for unavailable authority", async () => {
    const s = await setup(), nonce = vi.fn(() => "1".repeat(32));
    const readAction = vi.fn().mockResolvedValue(null), service = createWechatpayAppActionService({ readAction }, { ...s.options, nonce });
    expect(await service.read(randomUUID(), "a".repeat(64), s.request, "Synthetic order")).toEqual({ status: "reconciliation_required", action: null });
    expect(nonce).not.toHaveBeenCalled();
  });
});
