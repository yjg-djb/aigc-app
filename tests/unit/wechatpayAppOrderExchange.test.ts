import { constants, createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ProviderIntentRequest } from "../../server/context/payment.ts";
import { createWechatpayAppOrderExchange, type WechatpayAppOrderExchangeOptions, type WechatpayAppOrderResponse } from "../../server/integrations/wechatpay-app-order-exchange.ts";
import type { WechatpaySignedAppOrder } from "../../server/integrations/wechatpay-app-order.ts";

const merchant = generateKeyPairSync("rsa", { modulusLength: 2048 }), platform = generateKeyPairSync("rsa", { modulusLength: 2048 });
const instant = Date.parse("2026-09-06T08:00:00.123Z"), keyId = "PUB_KEY_ID_3000000001";
const unknown = { code: "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", statusCode: 502, retryable: true };
function input(): ProviderIntentRequest {
  return { localPaymentId: "98400000-0000-4000-8000-000000000001", orderId: "98500000-0000-4000-8000-000000000001",
    orderNo: "OD-synthetic-1", provider: "wechatpay", amountMinor: 10_000, currency: "CNY",
    expiresAt: new Date(instant + 600_000).toISOString(), idempotencyKey: "98600000-0000-4000-8000-000000000001" };
}
function response(body: string | Buffer = JSON.stringify({ prepay_id: "wxSyntheticPrepay1" }), timestampMs = instant): WechatpayAppOrderResponse {
  const rawBody = Buffer.from(body), timestamp = String(Math.floor(timestampMs / 1000)), nonce = "syntheticResponseNonce";
  const signature = sign("RSA-SHA256", Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), rawBody, Buffer.from("\n")]),
    { key: platform.privateKey, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
  return { statusCode: 200, rawBody, headers: { "Wechatpay-Timestamp": timestamp, "Wechatpay-Nonce": nonce, "Wechatpay-Serial": keyId, "Wechatpay-Signature": signature } };
}
function fixture() {
  let clock = instant;
  const transport = vi.fn<(command: WechatpaySignedAppOrder) => Promise<WechatpayAppOrderResponse>>(async () => response());
  const options: WechatpayAppOrderExchangeOptions = { merchantId: "1900000001", appId: "wxSyntheticApp1",
    notifyUrl: "https://merchant.example.test/wechat-notify", merchantCertificateSerial: "ABCD0123",
    merchantPrivateKeyPem: merchant.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    trustedKeys: [{ keyId, publicKeyPem: platform.publicKey.export({ type: "spki", format: "pem" }).toString() }],
    now: () => clock, transport };
  return { options, transport, setClock: (value: number) => { clock = value; } };
}

describe("candidate WeChat APP order exchange", () => {
  it("authenticates raw response bytes and binds the receipt to the exact captured command", async () => {
    const f = fixture(), request = { ...input() }, handle = createWechatpayAppOrderExchange(f.options).prepareExchange(request, "合成测试商品");
    request.amountMinor = 1;
    expect(f.transport).not.toHaveBeenCalled();
    const receipt = await handle.execute(), command = f.transport.mock.calls[0]![0];
    const auth = Object.fromEntries([...command.headers.Authorization.matchAll(/([a-z_]+)="([^"]+)"/gu)].map(m => [m[1]!, m[2]!]));
    expect(verify("RSA-SHA256", Buffer.from(`POST\n${command.path}\n${auth.timestamp}\n${auth.nonce_str}\n${command.body}\n`), merchant.publicKey, Buffer.from(auth.signature!, "base64"))).toBe(true);
    expect(receipt).toMatchObject({ provider: "wechatpay", request: input(), prepayId: "wxSyntheticPrepay1", expiresAt: input().expiresAt,
      reference: { providerPaymentId: "1900000001:98400000000040008000000000000001" },
      requestBodySha256: command.bodySha256, signatureKeyId: keyId, association: "direct_transport_response",
      responseBodySha256: createHash("sha256").update(response().rawBody).digest("hex") });
    for (const value of [handle, receipt, receipt.reference, receipt.request]) expect(Object.isFrozen(value)).toBe(true);
    for (const field of ["status", "clientAction", "signatureVerified", "Authorization", "body"]) expect(receipt).not.toHaveProperty(field);
    expect(JSON.stringify(receipt)).not.toContain("PRIVATE KEY");
  });
  it("shares one execution for concurrent and reentrant calls and later reads", async () => {
    const f = fixture(), handle = createWechatpayAppOrderExchange(f.options).prepareExchange(input(), "测试");
    let reentrant: Promise<unknown> | undefined;
    f.transport.mockImplementation(async () => { reentrant = handle.execute(); return response(); });
    const first = handle.execute(), second = handle.execute();
    expect(first).toBe(second);
    const receipt = await first;
    expect(reentrant).toBe(first); expect(await handle.execute()).toBe(receipt); expect(f.transport).toHaveBeenCalledTimes(1);
  });
  it("keeps distinct in-flight operations associated when their responses arrive out of order", async () => {
    const f = fixture(), resolve: Array<(value: WechatpayAppOrderResponse) => void> = [];
    f.transport.mockImplementation(() => new Promise(done => { resolve.push(done); }));
    const exchange = createWechatpayAppOrderExchange(f.options);
    const a = exchange.prepareExchange(input(), "A").execute();
    const b = exchange.prepareExchange({ ...input(), localPaymentId: "98400000-0000-4000-8000-000000000002" }, "B").execute();
    await Promise.resolve();
    resolve[1]!(response('{"prepay_id":"wxB"}')); resolve[0]!(response('{"prepay_id":"wxA"}'));
    expect(await a).toMatchObject({ prepayId: "wxA", request: { localPaymentId: input().localPaymentId } });
    expect(await b).toMatchObject({ prepayId: "wxB", request: { localPaymentId: "98400000-0000-4000-8000-000000000002" } });
  });
  it.each([400, 401, 403, 429, 500, 302, 204, "200"])("keeps status %s unknown without retrying or trusting its error body", async statusCode => {
    const f = fixture();
    f.transport.mockResolvedValue({ ...response('{"code":"OUT_TRADE_NO_USED","message":"sensitive detail"}'), statusCode: statusCode as number });
    const handle = createWechatpayAppOrderExchange(f.options).prepareExchange(input(), "测试"), result = handle.execute();
    await expect(result).rejects.toMatchObject(unknown);
    await expect(handle.execute()).rejects.toMatchObject(unknown);
    expect(f.transport).toHaveBeenCalledTimes(1);
    await expect(result).rejects.not.toHaveProperty("cause");
  });
  it.each(["reject", "throw"])("keeps a transport %s unknown and redacts the dependency error", async mode => {
    const f = fixture(), error = new Error("secret upstream request and headers");
    f.transport.mockImplementation(() => { if (mode === "throw") throw error; return Promise.reject(error); });
    const handle = createWechatpayAppOrderExchange(f.options).prepareExchange(input(), "测试");
    await expect(handle.execute()).rejects.toMatchObject({ ...unknown, message: "微信下单结果未知，需按原支付引用核查" });
    await expect(handle.execute()).rejects.toMatchObject(unknown); expect(f.transport).toHaveBeenCalledTimes(1);
  });
  it.each(["tamper", "missing", "duplicate", "unknown-key", "expired-signature", "wrong-key", "bad-utf8"])("rejects %s response evidence as an unknown outcome", async mode => {
    const f = fixture(); let reply = response();
    if (mode === "tamper") reply = { ...reply, rawBody: Buffer.from('{"prepay_id":"changed"}') };
    if (mode === "missing") reply = { ...reply, headers: {} };
    if (mode === "duplicate") reply = { ...reply, headers: { ...reply.headers, "wechatpay-serial": keyId } };
    if (mode === "unknown-key") reply = { ...reply, headers: { ...reply.headers, "Wechatpay-Serial": "PUB_KEY_ID_999" } };
    if (mode === "expired-signature") reply = response(undefined, instant - 301_000);
    if (mode === "wrong-key") reply = { ...reply, headers: { ...reply.headers, "Wechatpay-Signature": sign("RSA-SHA256", Buffer.from("wrong"), merchant.privateKey).toString("base64") } };
    if (mode === "bad-utf8") reply = response(Buffer.from([0xff]));
    f.transport.mockResolvedValue(reply);
    await expect(createWechatpayAppOrderExchange(f.options).prepareExchange(input(), "测试").execute()).rejects.toMatchObject(unknown);
  });
  it.each(["not json", "null", "[]", "{}", '{"prepay_id":1}', '{"prepay_id":""}', '{"prepay_id":"with space"}', JSON.stringify({ prepay_id: "x".repeat(65) })])("rejects signed invalid prepay body %s", async body => {
    const f = fixture(); f.transport.mockResolvedValue(response(body));
    await expect(createWechatpayAppOrderExchange(f.options).prepareExchange(input(), "测试").execute()).rejects.toMatchObject(unknown);
  });
  it("allows the local prepay identifier boundary and ignores unrelated fields", async () => {
    const f = fixture(); f.transport.mockResolvedValue(response(JSON.stringify({ prepay_id: "x".repeat(64), status: "SUCCESS", amount: 1, payer: "sensitive" })));
    const receipt = await createWechatpayAppOrderExchange(f.options).prepareExchange(input(), "测试").execute();
    expect(receipt.prepayId).toHaveLength(64); expect(receipt).not.toHaveProperty("status"); expect(receipt).not.toHaveProperty("payer");
  });
  it.each([30_001, -1, NaN, Infinity])("does not dispatch a stale or invalid clock delta %s", async delta => {
    const f = fixture(), handle = createWechatpayAppOrderExchange(f.options).prepareExchange(input(), "测试");
    f.setClock(instant + delta);
    await expect(handle.execute()).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_NOT_SENT", retryable: false });
    f.setClock(instant); await expect(handle.execute()).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_NOT_SENT" });
    expect(f.transport).not.toHaveBeenCalled();
  });
  it.each([64_999, 65_000])("rechecks the minimum dispatch margin at %i ms", async delta => {
    const f = fixture(), handle = createWechatpayAppOrderExchange(f.options).prepareExchange({ ...input(), expiresAt: new Date(instant + delta).toISOString() }, "测试");
    if (delta < 65_000) { await expect(handle.execute()).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_NOT_SENT" }); expect(f.transport).not.toHaveBeenCalled(); }
    else expect((await handle.execute()).expiresAt).toBe(new Date(instant + delta).toISOString());
  });
  it("caps prepay usability at two hours from dispatch without extending it for response latency", async () => {
    const f = fixture(), handle = createWechatpayAppOrderExchange(f.options).prepareExchange({ ...input(), expiresAt: new Date(instant + 86_400_000).toISOString() }, "测试");
    f.setClock(instant + 30_000);
    f.transport.mockImplementation(async () => { f.setClock(instant + 90_000); return response(undefined, instant + 90_000); });
    expect((await handle.execute()).expiresAt).toBe(new Date(instant + 30_000 + 7_200_000).toISOString());
  });
  it.each([600_000, -1, NaN])("rejects receipt after deadline or invalid receive clock %s", async delta => {
    const f = fixture();
    f.transport.mockImplementation(async () => { f.setClock(instant + delta); return response(undefined, Number.isFinite(delta) ? instant + delta : instant); });
    await expect(createWechatpayAppOrderExchange(f.options).prepareExchange(input(), "测试").execute()).rejects.toMatchObject(unknown);
  });
  it("captures transport and verification configuration before caller mutation", async () => {
    const f = fixture(), config = { ...f.options }, exchange = createWechatpayAppOrderExchange(config);
    config.transport = () => { throw new Error("replaced"); }; config.trustedKeys = []; config.now = () => 0;
    expect((await exchange.prepareExchange(input(), "测试").execute()).prepayId).toBe("wxSyntheticPrepay1");
    expect(f.transport).toHaveBeenCalledTimes(1);
  });
  it("rejects absent transport and untrusted key configuration before preparing any request", () => {
    const f = fixture();
    expect(() => createWechatpayAppOrderExchange({ ...f.options, transport: undefined as unknown as WechatpayAppOrderExchangeOptions["transport"] })).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ORDER_TRANSPORT_INVALID" }));
    expect(() => createWechatpayAppOrderExchange({ ...f.options, trustedKeys: [] })).toThrowError(expect.objectContaining({ code: "WECHATPAY_SIGNATURE_CONFIG_INVALID" }));
    expect(f.transport).not.toHaveBeenCalled();
  });
});
