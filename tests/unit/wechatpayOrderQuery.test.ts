import { verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createWechatpayOrderQuery, type WechatpayOrderQueryOptions } from "../../server/integrations/wechatpay-order-query.ts";
import { createWechatpayPaymentReference } from "../../server/integrations/wechatpay-payment-fact.ts";
import { createWechatpayQueryFixture } from "../fixtures/wechatpay-query.ts";

const reference = createWechatpayPaymentReference("1900000001", "98400000-0000-4000-8000-000000000001");
const input = () => ({ localPaymentId: reference.localPaymentId, orderId: "98500000-0000-4000-8000-000000000001", provider: "wechatpay", providerPaymentId: reference.providerPaymentId, amountMinor: 10000, currency: "CNY" });
const unconfirmed = { code: "WECHATPAY_ORDER_QUERY_UNCONFIRMED", retryable: true };
function fixture() {
  const f = createWechatpayQueryFixture(), transport = vi.fn<WechatpayOrderQueryOptions["transport"]>(async () => f.response(f.transaction(reference.outTradeNo)));
  return { ...f, transport, query: createWechatpayOrderQuery({ ...f.options, transport }) };
}
describe("original-reference WeChat APP query", () => {
  it("signs the exact GET path, merchant query and empty body with the merchant key", async () => {
    const f = fixture(), fact = await f.query.queryPayment(input()), command = f.transport.mock.calls[0]![0];
    const auth = Object.fromEntries([...command.headers.Authorization.matchAll(/([a-z_]+)="([^"]+)"/gu)].map(m => [m[1]!, m[2]!]));
    expect(command.path).toBe(`/v3/pay/transactions/out-trade-no/${reference.outTradeNo}?mchid=1900000001`);
    expect(command.method).toBe("GET"); expect(command.body).toBe("");
    const message = `GET\n${command.path}\n${auth.timestamp}\n${auth.nonce_str}\n\n`;
    expect(verify("RSA-SHA256", Buffer.from(message), f.merchantPublicKey, Buffer.from(auth.signature!, "base64"))).toBe(true);
    expect(verify("RSA-SHA256", Buffer.from(message.replace("mchid=1900000001", "mchid=1900000002")), f.merchantPublicKey, Buffer.from(auth.signature!, "base64"))).toBe(false);
    expect(fact).toMatchObject({ providerPaymentId: reference.providerPaymentId, status: "succeeded", amountMinor: 10000, signatureVerified: true, verificationMethod: "provider_query", metadata: { payer_total_minor: 8000 } });
    for (const item of [command, command.request, command.headers, fact, fact.metadata]) expect(Object.isFrozen(item)).toBe(true);
  });
  it.each([["NOTPAY", "pending"], ["CLOSED", "failed"]])("maps signed %s without inventing successful payment data", async (state, status) => {
    const f = fixture(), transaction: Record<string, unknown> = f.transaction(reference.outTradeNo, state);
    delete transaction.transaction_id; delete transaction.success_time;
    transaction.amount = { total: 10000, currency: "CNY" };
    f.transport.mockResolvedValue(f.response(transaction));
    expect(await f.query.queryPayment(input())).toMatchObject({ status, occurredAt: new Date(Math.floor(f.now / 1000) * 1000).toISOString(), metadata: { transaction_id: null, payer_total_minor: null } });
  });
  it.each(["REFUND", "USERPAYING", "REVOKED", "PAYERROR", "ACCEPT", "UNKNOWN"])("does not coerce %s into an APP payment fact", async state => {
    const f = fixture(); f.transport.mockResolvedValue(f.response(f.transaction(reference.outTradeNo, state)));
    await expect(f.query.queryPayment(input())).rejects.toMatchObject(unconfirmed);
  });
  it.each(["mchid", "appid", "out_trade_no", "trade_type"])("rejects a signed mismatched %s", async field => {
    const f = fixture(); f.transport.mockResolvedValue(f.response({ ...f.transaction(reference.outTradeNo), [field]: "other" }));
    await expect(f.query.queryPayment(input())).rejects.toMatchObject(unconfirmed);
  });
  it.each([404, 403, 429, 500])("does not treat HTTP %i as evidence of a failed payment", async statusCode => {
    const f = fixture(); f.transport.mockResolvedValue({ ...f.response({ code: "ORDER_NOT_EXIST" }), statusCode });
    await expect(f.query.queryPayment(input())).rejects.toMatchObject(unconfirmed); expect(f.transport).toHaveBeenCalledTimes(1);
  });
  it("rejects modified raw bytes and stale signature evidence", async () => {
    const f = fixture(), value = f.transaction(reference.outTradeNo);
    f.transport.mockResolvedValue({ ...f.response(value), rawBody: Buffer.from('{}') });
    await expect(f.query.queryPayment(input())).rejects.toMatchObject(unconfirmed);
    f.transport.mockResolvedValue(f.response(value, f.now - 301000));
    await expect(f.query.queryPayment(input())).rejects.toMatchObject(unconfirmed);
  });
  it.each(["2026-02-30T12:00:00Z", "2026-09-06T24:00:00Z", "invalid", null])("rejects invalid success time %s", async success_time => {
    const f = fixture(); f.transport.mockResolvedValue(f.response({ ...f.transaction(reference.outTradeNo), success_time }));
    await expect(f.query.queryPayment(input())).rejects.toMatchObject(unconfirmed);
  });
  it("accepts RFC3339 offset time but rejects a future success", async () => {
    const f = fixture(), transaction = f.transaction(reference.outTradeNo);
    f.transport.mockResolvedValue(f.response({ ...transaction, success_time: "2026-01-01T08:00:00+08:00" }));
    expect((await f.query.queryPayment(input())).occurredAt).toBe("2026-01-01T00:00:00.000Z");
    f.transport.mockResolvedValue(f.response({ ...transaction, success_time: new Date(f.now + 301000).toISOString() }));
    await expect(f.query.queryPayment(input())).rejects.toMatchObject(unconfirmed);
  });
  it.each([{ total: "10000" }, { total: -1 }, { payer_total: 10001 }, { currency: "USD" }, { payer_currency: "USD" }])("rejects invalid money fields %j", async patch => {
    const f = fixture(), transaction = f.transaction(reference.outTradeNo);
    f.transport.mockResolvedValue(f.response({ ...transaction, amount: { ...transaction.amount, ...patch } }));
    await expect(f.query.queryPayment(input())).rejects.toMatchObject(unconfirmed);
  });
  it("preserves authenticated amount mismatch for repository anomaly handling", async () => {
    const f = fixture(), transaction = f.transaction(reference.outTradeNo);
    f.transport.mockResolvedValue(f.response({ ...transaction, amount: { ...transaction.amount, total: 9999 } }));
    expect((await f.query.queryPayment(input())).amountMinor).toBe(9999);
  });
  it("uses deterministic event identity for the same signed observation and isolates changed results", async () => {
    const f = fixture(), first = await f.query.queryPayment(input());
    expect((await f.query.queryPayment(input())).providerEventId).toBe(first.providerEventId);
    f.transport.mockResolvedValue(f.response(f.transaction(reference.outTradeNo, "NOTPAY")));
    expect((await f.query.queryPayment(input())).providerEventId).not.toBe(first.providerEventId);
  });
  it.each([{ localPaymentId: "98400000-0000-4000-8000-000000000002" }, { providerPaymentId: "1900000002:wrong" }, { provider: "alipay" }, { amountMinor: "10000" }, { orderId: "wrong" }])("rejects invalid local scope %j before transport", async patch => {
    const f = fixture();
    await expect(f.query.queryPayment({ ...input(), ...patch } as ReturnType<typeof input>)).rejects.toBeInstanceOf(Error); expect(f.transport).not.toHaveBeenCalled();
  });
  it("captures the caller's amount and reference before asynchronous transport mutation", async () => {
    const f = fixture(), request = input();
    f.transport.mockImplementation(async command => { request.amountMinor = 1; request.localPaymentId = "changed"; expect(command.request.amountMinor).toBe(10000); return f.response(f.transaction(reference.outTradeNo)); });
    expect((await f.query.queryPayment(request)).metadata.local_payment_id).toBe(reference.localPaymentId);
  });
  it("redacts transport exceptions without retrying", async () => {
    const f = fixture(); f.transport.mockRejectedValue(new Error("sensitive credentials"));
    await expect(f.query.queryPayment(input())).rejects.toMatchObject({ ...unconfirmed, message: "微信查单未取得可用权威结果" }); expect(f.transport).toHaveBeenCalledTimes(1);
  });
});
