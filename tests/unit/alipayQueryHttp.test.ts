import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAlipayOrderQuery, type AlipaySignedOrderQuery } from "../../server/integrations/alipay-order-query.ts";
import { createAlipayOrderQueryHttpTransport, createAlipayQueryClient, type AlipayQueryHttpOptions } from "../../server/integrations/alipay-order-query-http.ts";
import { alipayNow, alipayVerifierOptions } from "../fixtures/alipay-app.ts";
import { alipayQueryBody, alipayQueryInput, alipayQueryResponse } from "../fixtures/alipay-query.ts";

const url = "https://openapi.alipay.com/gateway.do", unconfirmed = { code: "ALIPAY_ORDER_QUERY_UNCONFIRMED", retryable: true };
function response(body: BodyInit | Buffer | null = alipayQueryResponse().rawBody, headers: HeadersInit = { "content-type": "application/json; charset=utf-8" }, status = 200) {
  const reply = new Response(Buffer.isBuffer(body) ? new Uint8Array(body) : body, { status, headers }); Object.defineProperty(reply, "url", { value: url, configurable: true }); return reply;
}
function fixture() {
  const fetcher = vi.fn<AlipayQueryHttpOptions["fetcher"]>(async () => response());
  const options = { ...alipayVerifierOptions(), now: Date.now, fetcher, timeoutMs: 50 };
  async function command() {
    let sent: AlipaySignedOrderQuery | undefined;
    await createAlipayOrderQuery({ ...options, transport: async value => { sent = value; return alipayQueryResponse(); } }).queryPayment(alipayQueryInput()); return sent!;
  }
  return { options, fetcher, command, client: createAlipayQueryClient(options), transport: createAlipayOrderQueryHttpTransport(options) };
}
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] }); vi.setSystemTime(alipayNow); });
afterEach(() => { vi.useRealTimers(); });

describe("bounded Alipay query HTTP", () => {
  it.each(['text/html', 'text/html;charset=UTF-8', 'text/html; charset="utf-8"'])("verifies a signed JSON envelope labeled %s", async contentType => {
    const f = fixture();
    f.fetcher.mockResolvedValue(response(alipayQueryResponse().rawBody, { 'content-type': contentType }));
    expect(await f.client.queryPayment(alipayQueryInput())).toMatchObject({ status:'succeeded', signatureVerified:true });
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(['<html><body>Gateway error</body></html>', '{"alipay_trade_query_response":{"code":"10000","trade_status":"TRADE_SUCCESS"}}'])("rejects HTML or unsigned JSON despite a permitted content type", async body => {
    const f = fixture(); f.fetcher.mockResolvedValue(response(body, { 'content-type':'text/html; charset=utf-8' }));
    await expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed);
  });
  it("still rejects a tampered signed body labeled text/html", async () => {
    const f = fixture();
    f.fetcher.mockResolvedValue(response(alipayQueryResponse().rawBody.toString().replace('12.34','99.99'), { 'content-type':'text/html;charset=UTF-8' }));
    await expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed);
  });
  it("sends one fixed query-only POST with no cookies, redirects or cache and verifies the result", async () => {
    const f = fixture(), fact = await f.client.queryPayment(alipayQueryInput()), sent = f.fetcher.mock.calls[0]!;
    expect(sent[0]).toBe(url); expect(sent[1]).toMatchObject({ method: "POST", redirect: "error", credentials: "omit", cache: "no-store", headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" } });
    const fields = new URLSearchParams(String(sent[1].body)); expect(fields.get("method")).toBe("alipay.trade.query");
    expect(fact).toMatchObject({ status: "succeeded", amountMinor: 1234, signatureVerified: true }); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["url", "method", "body-method", "body-extra", "duplicate", "foreign-app", "foreign-seller", "reference", "trade-no", "encoding", "signature", "stale", "future", "headers"])("rejects %s command before network", async mode => {
    const f = fixture(), command = await f.command(), fields = new URLSearchParams(command.body);
    const mutations: Record<string, object> = { url: { url: url + "?method=alipay.trade.refund" }, method: { method: "GET" },
      "body-method": { body: command.body.replace("alipay.trade.query", "alipay.trade.refund") }, "body-extra": { body: command.body + "&app_auth_token=other" }, duplicate: { body: command.body + "&method=alipay.trade.query" },
      "foreign-app": { body: command.body.replace("2021000000000001", "2021000000000002") }, "foreign-seller": { request: { ...command.request, providerPaymentId: command.request.providerPaymentId.replace("2088000000000001", "2088000000000002") } },
      reference: { request: { ...command.request, localPaymentId: "98400000-0000-4000-8000-000000000002" } },
      "trade-no": { body: command.body.replace(encodeURIComponent(fields.get("biz_content")!), encodeURIComponent(JSON.stringify({ trade_no: "2026090622001400000000000001" }))) },
      encoding: { body: command.body.replace("%7B", "%ZZ") }, signature: { body: command.body.replace(/&sign=.*/u, "&sign=bad") },
      stale: { signedAt: new Date(alipayNow - 30001).toISOString() }, future: { signedAt: new Date(alipayNow + 1).toISOString() }, headers: { headers: { Accept: "text/html" } } };
    await expect(f.transport({ ...command, ...mutations[mode] } as AlipaySignedOrderQuery)).rejects.toMatchObject(unconfirmed); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("does not forward extra caller headers or read mutable options after construction", async () => {
    const f = fixture(), command = await f.command(), replacement = vi.fn(); f.options.fetcher = replacement; f.options.timeoutMs = 5000;
    await f.transport({ ...command, headers: { ...command.headers, Cookie: "private", Host: "other.test" } } as AlipaySignedOrderQuery);
    expect(f.fetcher.mock.calls[0]![1].headers).toEqual(command.headers); expect(replacement).not.toHaveBeenCalled();
  });
  it.each(["redirected", "wrong-url", "missing-content-type", "gbk", "duplicate-content-type", "oversized-length", "bad-length", "empty"])("rejects %s response and cancels its body", async mode => {
    const f = fixture(), reply = mode === "empty" ? response("") : response(), cancel = vi.spyOn(reply.body!, "cancel");
    if (mode === "redirected") Object.defineProperty(reply, "redirected", { value: true });
    if (mode === "wrong-url") Object.defineProperty(reply, "url", { value: "https://other.test/" });
    if (mode === "missing-content-type") reply.headers.delete("content-type");
    if (mode === "gbk") reply.headers.set("content-type", "application/json; charset=gbk");
    if (mode === "duplicate-content-type") reply.headers.set("content-type", "application/json, text/html");
    if (mode === "oversized-length") reply.headers.set("content-length", "65537");
    if (mode === "bad-length") reply.headers.set("content-length", "12, 12");
    f.fetcher.mockResolvedValue(reply); await expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed);
    if (mode !== "empty") expect(cancel).toHaveBeenCalled(); expect(f.fetcher).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it.each([302, 404, 429, 500])("keeps HTTP %i unconfirmed without an immediate retry", async status => {
    const f = fixture(); f.fetcher.mockResolvedValue(response("failure", undefined, status)); await expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed); expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it("bounds an uncooperative fetch and cancels the discarded late response", async () => {
    const f = fixture(); let deliver!: (value: Response) => void;
    f.fetcher.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
    const assertion = expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed);
    await vi.advanceTimersByTimeAsync(50); await assertion; expect(f.fetcher.mock.calls[0]![1].signal!.aborted).toBe(true);
    const late = response(), cancel = vi.spyOn(late.body!, "cancel"); deliver(late); await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it("uses the original deadline for slow fetch plus stalled body, even if cancellation never resolves", async () => {
    const f = fixture(), cancel = vi.fn(() => new Promise<void>(() => undefined));
    f.fetcher.mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 30)); return response(new ReadableStream({ cancel })); });
    const assertion = expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed);
    await vi.advanceTimersByTimeAsync(50); await assertion; expect(cancel).toHaveBeenCalled(); expect(f.fetcher.mock.calls[0]![1].signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });
  it("honors pre-abort and in-flight cancellation without waiting for fetch", async () => {
    const f = fixture(), before = new AbortController(); before.abort();
    await expect(f.client.queryPayment(alipayQueryInput(), before.signal)).rejects.toMatchObject(unconfirmed); expect(f.fetcher).not.toHaveBeenCalled();
    let reached!: () => void; const started = new Promise<void>(resolve => { reached = resolve; }); f.fetcher.mockImplementation(() => { reached(); return new Promise(() => undefined); }); const controller = new AbortController();
    const assertion = expect(f.client.queryPayment(alipayQueryInput(), controller.signal)).rejects.toMatchObject(unconfirmed); await started; controller.abort(); await assertion;
    expect(f.fetcher.mock.calls[0]![1].signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["bytes", "chunks", "read-error"])("bounds streaming %s without publishing a fact", async mode => {
    const f = fixture(), cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ pull(controller) { if (mode === "read-error") { controller.error(new Error("private-read-error")); return; } if (mode === "bytes") { controller.enqueue(new Uint8Array(65537)); return; } controller.enqueue(new Uint8Array()); }, cancel });
    f.fetcher.mockResolvedValue(response(stream)); await expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed);
    if (mode !== "read-error") expect(cancel).toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it("passes split UTF-8 bytes unchanged to signature verification", async () => {
    const f = fixture(), bytes = alipayQueryResponse(JSON.stringify(alipayQueryBody({ msg: "合成成功" }))).rawBody;
    f.fetcher.mockResolvedValue(response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.subarray(i, i + 3)); controller.close(); } })));
    expect((await f.client.queryPayment(alipayQueryInput())).status).toBe("succeeded");
  });
  it("accepts an authenticated response exactly at the 64 KiB boundary", async () => {
    const f = fixture(), empty = alipayQueryResponse(JSON.stringify(alipayQueryBody({ extra: "" })));
    const signed = alipayQueryResponse(JSON.stringify(alipayQueryBody({ extra: "A".repeat(65536 - empty.rawBody.length) })));
    expect(signed.rawBody.length).toBe(65536); f.fetcher.mockResolvedValue(response(signed.rawBody, { "content-type": "application/json", "content-length": "65536" }));
    expect((await f.client.queryPayment(alipayQueryInput())).status).toBe("succeeded");
  });
  it("rejects valid HTTP carrying bad signatures or another order without retry", async () => {
    const f = fixture(); f.fetcher.mockResolvedValue(response(alipayQueryResponse().rawBody.toString().replace("12.34", "99.99")));
    await expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed);
    f.fetcher.mockResolvedValue(response(alipayQueryResponse(JSON.stringify(alipayQueryBody({ out_trade_no: "98400000000040008000000000000002" }))).rawBody));
    await expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject(unconfirmed); expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it("preserves pending and review-required through the composed client", async () => {
    const f = fixture(); f.fetcher.mockResolvedValue(response(alipayQueryResponse(JSON.stringify(alipayQueryBody({ trade_status: "WAIT_BUYER_PAY", send_pay_date: undefined, trade_no: undefined }))).rawBody));
    expect((await f.client.queryPayment(alipayQueryInput())).status).toBe("pending");
    f.fetcher.mockResolvedValue(response(alipayQueryResponse(JSON.stringify(alipayQueryBody({ trade_status: "TRADE_CLOSED" }))).rawBody));
    await expect(f.client.queryPayment(alipayQueryInput())).rejects.toMatchObject({ code: "ALIPAY_ORDER_QUERY_REVIEW_REQUIRED" });
  });
  it.each([0, 9, 5001, NaN])("rejects timeout budget %s before use", timeoutMs => { const f = fixture(); expect(() => createAlipayQueryClient({ ...f.options, timeoutMs })).toThrow(); });
});
