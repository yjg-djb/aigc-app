import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWechatpayOrderQuery, type WechatpaySignedOrderQuery } from "../../server/integrations/wechatpay-order-query.ts";
import { createWechatpayOrderQueryHttpTransport, createWechatpayQueryClient } from "../../server/integrations/wechatpay-order-query-http.ts";
import { createWechatpayPaymentReference } from "../../server/integrations/wechatpay-payment-fact.ts";
import type { WechatpayHttpOptions } from "../../server/integrations/wechatpay-http-response.ts";
import { createWechatpayQueryFixture } from "../fixtures/wechatpay-query.ts";

const reference = createWechatpayPaymentReference("1900000001", "98400000-0000-4000-8000-000000000001");
const request = () => ({ localPaymentId: reference.localPaymentId, orderId: "98500000-0000-4000-8000-000000000001", provider: "wechatpay", providerPaymentId: reference.providerPaymentId, amountMinor: 10000, currency: "CNY" });
const url = `https://api.mch.weixin.qq.com/v3/pay/transactions/out-trade-no/${reference.outTradeNo}?mchid=1900000001`;
const unconfirmed = { code: "WECHATPAY_ORDER_QUERY_UNCONFIRMED", retryable: true };
function fixture() {
  const f = createWechatpayQueryFixture();
  function reply(state = "SUCCESS") {
    const signed = f.response(f.transaction(reference.outTradeNo, state));
    const response = new Response(signed.rawBody, { status: signed.statusCode, headers: signed.headers });
    Object.defineProperty(response, "url", { value: url, configurable: true });
    return response;
  }
  const fetcher = vi.fn<WechatpayHttpOptions["fetcher"]>(async () => reply()), options = { ...f.options, fetcher, timeoutMs: 50 };
  async function command(): Promise<WechatpaySignedOrderQuery> {
    let captured: WechatpaySignedOrderQuery | undefined;
    await createWechatpayOrderQuery({ ...f.options, transport: async value => { captured = value; return f.response(f.transaction(reference.outTradeNo)); } }).queryPayment(request());
    return captured!;
  }
  return { ...f, reply, fetcher, options, command, client: createWechatpayQueryClient(options), transport: createWechatpayOrderQueryHttpTransport(options) };
}
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] }); vi.setSystemTime("2026-09-06T09:00:00.000Z"); });
afterEach(() => { vi.useRealTimers(); });

describe("complete bounded WeChat query client", () => {
  it("sends only a fixed-origin GET without a body and returns an authenticated original-reference fact", async () => {
    const f = fixture(), fact = await f.client.queryPayment(request()), sent = f.fetcher.mock.calls[0]!;
    expect(sent[0]).toBe(url); expect(sent[1]).toMatchObject({ method: "GET", redirect: "error", credentials: "omit", cache: "no-store" });
    expect(sent[1]).not.toHaveProperty("body"); expect(Object.keys(sent[1].headers!)).toHaveLength(2);
    expect(fact).toMatchObject({ providerPaymentId: reference.providerPaymentId, status: "succeeded", signatureVerified: true, amountMinor: 10000 });
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([["NOTPAY", "pending"], ["CLOSED", "failed"]])("preserves signed %s through the HTTP and verification chain", async (state, status) => {
    const f = fixture(); f.fetcher.mockImplementation(async () => f.reply(state));
    expect((await f.client.queryPayment(request())).status).toBe(status);
  });
  it.each(["foreign-url", "duplicate-query", "foreign-merchant", "reference", "body", "post", "stale", "authorization"])("rejects %s command before sending", async mode => {
    const f = fixture(), command = await f.command();
    const changes: Record<string, object> = {
      "foreign-url": { path: "https://other.test/" }, "duplicate-query": { path: command.path + "&mchid=1900000001" },
      "foreign-merchant": { path: command.path.replace("mchid=1900000001", "mchid=1900000002") },
      reference: { request: { ...command.request, localPaymentId: "98400000-0000-4000-8000-000000000002" } },
      body: { body: "unexpected" }, post: { method: "POST" }, stale: { signedAt: new Date(f.now - 30001).toISOString() },
      authorization: { headers: { ...command.headers, Authorization: command.headers.Authorization + "\r\nHost: other.test" } },
    };
    await expect(f.transport({ ...command, ...changes[mode] } as WechatpaySignedOrderQuery)).rejects.toMatchObject(unconfirmed); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("does not forward caller-added headers", async () => {
    const f = fixture(), original = await f.command();
    await f.transport({ ...original, headers: { ...original.headers, Cookie: "private", Host: "other.test" } } as WechatpaySignedOrderQuery);
    expect(f.fetcher.mock.calls[0]![1].headers).toEqual(original.headers);
  });
  it.each(["redirect", "wrong-url", "signature", "oversized"])("rejects %s response without publishing a fact", async mode => {
    const f = fixture(), reply = f.reply();
    if (mode === "redirect") Object.defineProperty(reply, "redirected", { value: true });
    if (mode === "wrong-url") Object.defineProperty(reply, "url", { value: "https://other.test/" });
    if (mode === "signature") reply.headers.delete("Wechatpay-Signature");
    if (mode === "oversized") reply.headers.set("Content-Length", "1048577");
    f.fetcher.mockResolvedValue(reply); await expect(f.client.queryPayment(request())).rejects.toMatchObject(unconfirmed); expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects another order's valid signed response even when the HTTP URL matches", async () => {
    const f = fixture(), other = createWechatpayPaymentReference("1900000001", "98400000-0000-4000-8000-000000000002");
    f.fetcher.mockImplementation(async actualUrl => { const reply = f.reply(); Object.defineProperty(reply, "url", { value: actualUrl }); return reply; });
    await expect(f.client.queryPayment({ ...request(), localPaymentId: other.localPaymentId, providerPaymentId: other.providerPaymentId })).rejects.toMatchObject(unconfirmed);
  });
  it("bounds an uncooperative fetch and discards its late response", async () => {
    const f = fixture(); let deliver!: (value: Response) => void;
    f.fetcher.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
    const result = f.client.queryPayment(request()), assertion = expect(result).rejects.toMatchObject(unconfirmed);
    await vi.advanceTimersByTimeAsync(50); await assertion;
    expect(f.fetcher.mock.calls[0]![1].signal!.aborted).toBe(true);
    const late = f.reply(), cancel = vi.spyOn(late.body!, "cancel"); deliver(late);
    await vi.advanceTimersByTimeAsync(0); expect(cancel).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it("bounds stalled response reading with the same request deadline", async () => {
    const f = fixture(), cancel = vi.fn(() => new Promise<void>(() => undefined));
    const reply = new Response(new ReadableStream({ cancel })); Object.defineProperty(reply, "url", { value: url }); f.fetcher.mockResolvedValue(reply);
    const result = f.client.queryPayment(request()), assertion = expect(result).rejects.toMatchObject(unconfirmed);
    await vi.advanceTimersByTimeAsync(50); await assertion; expect(cancel).toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it("propagates cancellation through the composed client without interpreting it as failed payment", async () => {
    const f = fixture(), before = new AbortController(); before.abort();
    await expect(f.client.queryPayment(request(), before.signal)).rejects.toMatchObject(unconfirmed); expect(f.fetcher).not.toHaveBeenCalled();
    f.fetcher.mockImplementation(() => new Promise(() => undefined));
    const controller = new AbortController(), result = f.client.queryPayment(request(), controller.signal), assertion = expect(result).rejects.toMatchObject(unconfirmed);
    controller.abort(); await assertion; expect(f.fetcher.mock.calls[0]![1].signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });
  it.each([404, 429, 500])("keeps HTTP %i unconfirmed and performs no immediate retry", async status => {
    const f = fixture(); f.fetcher.mockImplementation(async () => { const reply = new Response('{"code":"ORDER_NOT_EXIST"}', { status }); Object.defineProperty(reply, "url", { value: url }); return reply; });
    await expect(f.client.queryPayment(request())).rejects.toMatchObject(unconfirmed); expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it("captures transport options at construction", async () => {
    const f = fixture(), replacement = vi.fn(); f.options.fetcher = replacement; f.options.timeoutMs = 5000;
    expect((await f.client.queryPayment(request())).status).toBe("succeeded"); expect(replacement).not.toHaveBeenCalled();
  });
  it.each([0, 5001, NaN, "50"])("rejects invalid timeout %s before constructing the query client", timeoutMs => {
    const f = fixture(); expect(() => createWechatpayQueryClient({ ...f.options, timeoutMs: timeoutMs as number })).toThrowError(expect.objectContaining({ code: "WECHATPAY_ORDER_QUERY_HTTP_CONFIG_INVALID" }));
  });
});
