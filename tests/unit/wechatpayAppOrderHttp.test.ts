import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWechatpayAppOrderSigner, type WechatpaySignedAppOrder } from "../../server/integrations/wechatpay-app-order.ts";
import { createWechatpayAppOrderExchange } from "../../server/integrations/wechatpay-app-order-exchange.ts";
import { createWechatpayAppOrderHttpTransport, type WechatpayAppOrderHttpOptions } from "../../server/integrations/wechatpay-app-order-http.ts";

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 }), platform = generateKeyPairSync("rsa", { modulusLength: 2048 });
const instant = Date.parse("2026-09-06T08:30:00.123Z"), url = "https://api.mch.weixin.qq.com/v3/pay/transactions/app";
const options = { merchantId: "1900000001", appId: "wxSyntheticApp1", notifyUrl: "https://merchant.example.test/wechat-notify",
  merchantCertificateSerial: "ABCD0123", merchantPrivateKeyPem: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
const input = () => ({ localPaymentId: "98400000-0000-4000-8000-000000000001", orderId: "98500000-0000-4000-8000-000000000001",
  orderNo: "OD-synthetic-1", provider: "wechatpay", amountMinor: 10_000, currency: "CNY", expiresAt: new Date(instant + 600_000).toISOString(), idempotencyKey: "98600000-0000-4000-8000-000000000001" });
const command = () => createWechatpayAppOrderSigner(options).prepareIntent(input(), "合成测试商品");
const unknown = { code: "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", retryable: true };
function response(body: BodyInit | null = '{"prepay_id":"wxSynthetic1"}', init?: ResponseInit): Response {
  const result = new Response(body, init);
  Object.defineProperty(result, "url", { value: url, configurable: true });
  return result;
}
function fixture() {
  const fetcher = vi.fn<WechatpayAppOrderHttpOptions["fetcher"]>(async () => response());
  return { fetcher, transport: createWechatpayAppOrderHttpTransport({ fetcher, timeoutMs: 50 }) };
}
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] }); vi.setSystemTime(instant); });
afterEach(() => { vi.useRealTimers(); });

describe("bounded candidate WeChat APP order HTTP transport", () => {
  it("uses the fixed HTTPS URL, exact signed body and only approved headers", async () => {
    const f = fixture(), original = command(), request = { ...original, headers: { ...original.headers, Cookie: "sensitive", Host: "other.test" } };
    const result = await f.transport(request), sent = f.fetcher.mock.calls[0]!;
    expect(sent[0]).toBe(url);
    expect(sent[1]).toMatchObject({ method: "POST", body: original.body, headers: original.headers, redirect: "error", credentials: "omit", cache: "no-store" });
    expect(Object.keys(sent[1]!.headers!)).toHaveLength(3);
    expect(result.rawBody.toString()).toBe('{"prepay_id":"wxSynthetic1"}');
    expect(result).not.toHaveProperty("prepayId"); expect(result).not.toHaveProperty("signatureVerified");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("composes with the exchange to authenticate an actual signed synthetic response", async () => {
    const f = fixture(), body = Buffer.from('{"prepay_id":"wxSynthetic1"}'), timestamp = String(Math.floor(instant / 1000)), nonce = "syntheticResponseNonce";
    const signature = sign("RSA-SHA256", Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), body, Buffer.from("\n")]), platform.privateKey).toString("base64");
    f.fetcher.mockResolvedValue(response(body, { headers: { "Wechatpay-Timestamp": timestamp, "Wechatpay-Nonce": nonce, "Wechatpay-Serial": "PUB_KEY_ID_3000000001", "Wechatpay-Signature": signature } }));
    const handle = createWechatpayAppOrderExchange({ ...options, trustedKeys: [{ keyId: "PUB_KEY_ID_3000000001", publicKeyPem: platform.publicKey.export({ type: "spki", format: "pem" }).toString() }], transport: f.transport }).prepareExchange(input(), "测试");
    expect(await handle.execute()).toMatchObject({ prepayId: "wxSynthetic1", request: input(), association: "direct_transport_response" });
    await handle.execute(); expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["method", "path", "hash", "authorization", "accept", "expiry", "stale"])("rejects invalid %s before sending", async field => {
    const f = fixture(), original = command();
    const variants: Record<string, unknown> = { method: { method: "GET" }, path: { path: "https://other.test/" }, hash: { body: original.body + " " },
      authorization: { headers: { ...original.headers, Authorization: original.headers.Authorization + "\r\nHost: other.test" } },
      accept: { headers: { ...original.headers, Accept: "text/html" } }, expiry: { request: { ...original.request, expiresAt: new Date(instant + 64_999).toISOString() } }, stale: { signedAt: new Date(instant - 30_001).toISOString() } };
    await expect(f.transport({ ...original, ...variants[field] as object } as WechatpaySignedAppOrder)).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_NOT_SENT", retryable: false });
    expect(f.fetcher).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it.each([9, 5001, NaN, 10.5, "50"])("rejects invalid timeout %s", timeoutMs => {
    expect(() => createWechatpayAppOrderHttpTransport({ fetcher: fetch, timeoutMs: timeoutMs as number })).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ORDER_HTTP_CONFIG_INVALID" }));
  });
  it("captures configuration and request bytes before asynchronous caller mutation", async () => {
    const f = fixture(), config = { fetcher: f.fetcher, timeoutMs: 50 }, transport = createWechatpayAppOrderHttpTransport(config), request = { ...command() };
    const promise = transport(request); request.body = "tampered"; config.timeoutMs = 5000; config.fetcher = vi.fn();
    await promise; expect(f.fetcher.mock.calls[0]![1]!.body).not.toBe("tampered"); expect(config.fetcher).not.toHaveBeenCalled();
  });
  it.each(["redirected", "foreign-url", "empty-url"])("rejects %s response and cancels its body", async mode => {
    const f = fixture(), cancel = vi.fn(), reply = response(new ReadableStream({ cancel }));
    if (mode === "redirected") Object.defineProperty(reply, "redirected", { value: true });
    else Object.defineProperty(reply, "url", { value: mode === "empty-url" ? "" : "https://other.test/" });
    f.fetcher.mockResolvedValue(reply);
    await expect(f.transport(command())).rejects.toMatchObject(unknown);
    expect(cancel).toHaveBeenCalledTimes(1); expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["1048577", "-1", "1, 1", "1.5"])("rejects oversized or ambiguous declared length %s before reading", async length => {
    const f = fixture(), cancel = vi.fn();
    f.fetcher.mockResolvedValue(response(new ReadableStream({ cancel }), { headers: { "Content-Length": length } }));
    await expect(f.transport(command())).rejects.toMatchObject(unknown); expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("enforces actual byte count despite a false small content length", async () => {
    const f = fixture(); f.fetcher.mockResolvedValue(response(new Uint8Array(1_048_577), { headers: { "Content-Length": "1" } }));
    await expect(f.transport(command())).rejects.toMatchObject(unknown);
  });
  it("accepts exactly 1 MiB and returns independent raw bytes without decoding", async () => {
    const f = fixture(), bytes = new Uint8Array(1_048_576).fill(255); f.fetcher.mockResolvedValue(response(bytes));
    const result = await f.transport(command()); expect(result.rawBody.length).toBe(bytes.length); expect(result.rawBody[0]).toBe(255);
    bytes[0] = 0; expect(result.rawBody[0]).toBe(255);
  });
  it("bounds empty stream chunks as well as bytes", async () => {
    const f = fixture(), cancel = vi.fn(); let count = 0;
    f.fetcher.mockResolvedValue(response(new ReadableStream({ pull(controller) { count++; controller.enqueue(new Uint8Array(0)); }, cancel })));
    await expect(f.transport(command())).rejects.toMatchObject(unknown); expect(count).toBeLessThanOrEqual(4098); expect(cancel).toHaveBeenCalled();
  });
  it.each([null, ""])("rejects an absent or empty body %j", async body => {
    const f = fixture(); f.fetcher.mockResolvedValue(response(body));
    await expect(f.transport(command())).rejects.toMatchObject(unknown);
  });
  it("returns non-200 evidence without declaring a terminal payment failure or retrying", async () => {
    const f = fixture(); f.fetcher.mockResolvedValue(response('{"code":"OUT_TRADE_NO_USED"}', { status: 403 }));
    expect((await f.transport(command())).statusCode).toBe(403); expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it("bounds a fetch that ignores abort and cancels a late response", async () => {
    const f = fixture(); let deliver!: (value: Response) => void;
    f.fetcher.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
    const result = f.transport(command()), assertion = expect(result).rejects.toMatchObject(unknown);
    await vi.advanceTimersByTimeAsync(50); await assertion;
    expect(f.fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    const cancel = vi.fn(); deliver(response(new ReadableStream({ cancel })));
    await vi.advanceTimersByTimeAsync(0); expect(cancel).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it("bounds a stalled body even when cancellation never finishes", async () => {
    const f = fixture(), cancel = vi.fn(() => new Promise<void>(() => undefined));
    f.fetcher.mockResolvedValue(response(new ReadableStream({ cancel })));
    const result = f.transport(command()), assertion = expect(result).rejects.toMatchObject(unknown);
    await vi.advanceTimersByTimeAsync(50); await assertion;
    expect(cancel).toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it("uses one absolute budget for headers and body instead of resetting a timer per chunk", async () => {
    const f = fixture(); let deliver!: (value: Response) => void;
    f.fetcher.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
    const result = f.transport(command()), assertion = expect(result).rejects.toMatchObject(unknown);
    await vi.advanceTimersByTimeAsync(40); deliver(response(new ReadableStream()));
    await vi.advanceTimersByTimeAsync(10); await assertion; expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects pre-abort without sending and treats abort after dispatch as unknown", async () => {
    const f = fixture(), before = new AbortController(); before.abort("private reason");
    await expect(f.transport(command(), before.signal)).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_NOT_SENT" });
    expect(f.fetcher).not.toHaveBeenCalled();
    f.fetcher.mockImplementation(() => new Promise(() => undefined));
    const during = new AbortController(), result = f.transport(command(), during.signal), assertion = expect(result).rejects.toMatchObject(unknown);
    during.abort("private reason"); await assertion;
    expect(f.fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });
  it("redacts a fetch failure and never retries the POST", async () => {
    const f = fixture(); f.fetcher.mockRejectedValue(new Error("secret Authorization"));
    await expect(f.transport(command())).rejects.toMatchObject({ ...unknown, message: "微信下单传输结果未知，需按原支付引用核查" });
    expect(f.fetcher).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it("redacts a response-stream failure and aborts the underlying request", async () => {
    const f = fixture();
    f.fetcher.mockResolvedValue(response(new ReadableStream({ start(controller) { controller.error(new Error("private response detail")); } })));
    await expect(f.transport(command())).rejects.toMatchObject({ ...unknown, message: "微信下单传输结果未知，需按原支付引用核查" });
    expect(f.fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true); expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it("retains signature headers while excluding cookies and unrelated response metadata", async () => {
    const f = fixture(); f.fetcher.mockResolvedValue(response("bytes", { headers: { "Wechatpay-Serial": "PUB_KEY_ID_1", "Set-Cookie": "private", "X-Internal-Secret": "private" } }));
    const result = await f.transport(command());
    expect(result.headers).toEqual({ "wechatpay-serial": "PUB_KEY_ID_1" }); expect(Object.isFrozen(result.headers)).toBe(true);
  });
  it("removes the abort listener after success so a later caller abort does not affect the finished request", async () => {
    const f = fixture(), controller = new AbortController(); await f.transport(command(), controller.signal);
    controller.abort(); expect(f.fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(false); expect(vi.getTimerCount()).toBe(0);
  });
});
