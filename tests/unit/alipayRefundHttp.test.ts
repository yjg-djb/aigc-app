import { constants, createHash, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAlipayRefundSigner, type AlipayRefundRequest, type AlipaySignedRefundCommand } from "../../server/integrations/alipay-refund.ts";
import { createAlipayRefundClient, createAlipayRefundHttpTransport, type AlipayRefundHttpOptions } from "../../server/integrations/alipay-refund-http.ts";
import { alipayNow, alipayPlatformKeys, alipayVerifierOptions } from "../fixtures/alipay-app.ts";
import { alipayQueryInput } from "../fixtures/alipay-query.ts";

type Operation = "refund" | "query";
const url = "https://openapi.alipay.com/gateway.do";
const input = (): AlipayRefundRequest => ({ ...alipayQueryInput(), localRefundId: "98700000-0000-4000-8000-000000000001", transactionId: "2026090622001400000000000001", totalMinor: 1234, refundMinor: 234, currency: "CNY" });
const failure = (operation: Operation) => ({ code: operation === "refund" ? "ALIPAY_REFUND_OUTCOME_UNKNOWN" : "ALIPAY_REFUND_QUERY_UNCONFIRMED", retryable: operation === "query", recovery: "query_original_refund" });
function bytes(operation: Operation, change: Record<string, unknown> = {}) {
  const body = JSON.stringify({ code: "10000", msg: "合成响应", trade_no: input().transactionId, out_trade_no: input().localPaymentId.replaceAll("-", ""),
    ...(operation === "refund" ? { refund_fee: "2.34", fund_change: "Y" } : { out_request_no: input().localRefundId.replaceAll("-", ""), total_amount: "12.34", refund_amount: "2.34", refund_status: "REFUND_SUCCESS" }), ...change });
  const signature = sign("RSA-SHA256", Buffer.from(body), { key: alipayPlatformKeys.privateKey, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
  return Buffer.from(`{"${operation === "refund" ? "alipay_trade_refund_response" : "alipay_trade_fastpay_refund_query_response"}":${body},"sign":${JSON.stringify(signature)}}`);
}
function response(body: BodyInit | Buffer | null, status = 200) {
  const result = new Response(Buffer.isBuffer(body) ? new Uint8Array(body) : body, { status, headers: { "content-type": "application/json; charset=utf-8" } });
  Object.defineProperty(result, "url", { value: url, configurable: true }); return result;
}
function fixture(operation: Operation = "query") {
  const fetcher = vi.fn<AlipayRefundHttpOptions["fetcher"]>(async () => response(bytes(operation)));
  const options = { ...alipayVerifierOptions(), fetcher, timeoutMs: 50, now: Date.now }, signer = createAlipayRefundSigner(options), client = createAlipayRefundClient(options);
  const command = operation === "refund" ? signer.prepareRefund(input(), "原路退款 & 核对") : signer.prepareQuery(input());
  return { options, fetcher, command, client, transport: createAlipayRefundHttpTransport(options), run: (signal?: AbortSignal) => operation === "refund" ? client.requestRefund(input(), "原路退款 & 核对", signal) : client.queryRefund(input(), signal) };
}
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] }); vi.setSystemTime(alipayNow); });
afterEach(() => { vi.useRealTimers(); });

describe("Alipay bounded refund HTTP candidate", () => {
  for (const operation of ["refund", "query"] as const) {
    it(`${operation} authenticates signed gateway JSON labelled as HTML`, async () => {
      const f = fixture(operation);
      const reply = response(bytes(operation));
      reply.headers.set("content-type", "text/html;charset=utf-8");
      f.fetcher.mockResolvedValueOnce(reply);
      expect((await f.run()).status).toBe(operation === "refund" ? "query_required" : "succeeded");

      const errorPage = response("<html>Service unavailable</html>");
      errorPage.headers.set("content-type", "text/html;charset=utf-8");
      f.fetcher.mockResolvedValueOnce(errorPage);
      await expect(f.run()).rejects.toMatchObject(failure(operation));
    });
    it(`${operation} sends exactly one fixed POST and authenticates the original response`, async () => {
      const f = fixture(operation), result = await f.run(); expect(result.status).toBe(operation === "refund" ? "query_required" : "succeeded");
      expect(f.fetcher).toHaveBeenCalledTimes(1); expect(f.fetcher.mock.calls[0]![0]).toBe(url);
      expect(f.fetcher.mock.calls[0]![1]).toMatchObject({ method: "POST", redirect: "error", credentials: "omit", cache: "no-store", body: f.command.body });
      expect(vi.getTimerCount()).toBe(0);
    });
    for (const mode of ["redirect", "wrong-url", "missing-type", "gbk", "duplicate-type", "oversize-length", "bad-length", "empty", "no-body"]) it(`${operation} rejects ${mode} response and cleans up`, async () => {
      const f = fixture(operation), reply = response(mode === "empty" ? "" : mode === "no-body" ? null : bytes(operation)), cancel = reply.body ? vi.spyOn(reply.body, "cancel") : null;
      if (mode === "redirect") Object.defineProperty(reply, "redirected", { value: true });
      if (mode === "wrong-url") Object.defineProperty(reply, "url", { value: "https://other.invalid/" });
      if (mode === "missing-type") reply.headers.delete("content-type");
      if (mode === "gbk") reply.headers.set("content-type", "application/json; charset=gbk");
      if (mode === "duplicate-type") reply.headers.set("content-type", "application/json, text/html");
      if (mode === "oversize-length") reply.headers.set("content-length", "65537");
      if (mode === "bad-length") reply.headers.set("content-length", "2, 2");
      f.fetcher.mockResolvedValue(reply); await expect(f.run()).rejects.toMatchObject(failure(operation));
      if (cancel && mode !== "empty") expect(cancel).toHaveBeenCalled(); expect(f.fetcher).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
    });
    for (const status of [302, 429, 500]) it(`${operation} HTTP ${status} does not automatically resend`, async () => {
      const f = fixture(operation); f.fetcher.mockResolvedValue(response("unavailable", status)); await expect(f.run()).rejects.toMatchObject(failure(operation)); expect(f.fetcher).toHaveBeenCalledTimes(1);
    });
    for (const mode of ["bytes", "chunks", "read-error"]) it(`${operation} bounds stream ${mode}`, async () => {
      const f = fixture(operation), cancel = vi.fn();
      f.fetcher.mockResolvedValue(response(new ReadableStream<Uint8Array>({ pull(controller) {
        if (mode === "read-error") { controller.error(new Error("private diagnostic")); return; }
        controller.enqueue(new Uint8Array(mode === "bytes" ? 65537 : 0));
      }, cancel })));
      await expect(f.run()).rejects.toMatchObject(failure(operation)); if (mode !== "read-error") expect(cancel).toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
    });
    it(`${operation} timeout bounds uncooperative fetch and discards late bytes`, async () => {
      const f = fixture(operation); let deliver!: (reply: Response) => void;
      f.fetcher.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
      const rejected = expect(f.run()).rejects.toMatchObject(failure(operation)); await vi.advanceTimersByTimeAsync(50); await rejected;
      expect(f.fetcher.mock.calls[0]![1].signal!.aborted).toBe(true); const late = response(bytes(operation)), cancel = vi.spyOn(late.body!, "cancel");
      deliver(late); await vi.advanceTimersByTimeAsync(0); expect(cancel).toHaveBeenCalledTimes(1); expect(f.fetcher).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
    });
    it(`${operation} shares one deadline across headers and stalled body with uncooperative cleanup`, async () => {
      const f = fixture(operation), cancel = vi.fn(() => new Promise<void>(() => undefined));
      f.fetcher.mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 30)); return response(new ReadableStream({ cancel })); });
      const rejected = expect(f.run()).rejects.toMatchObject(failure(operation)); await vi.advanceTimersByTimeAsync(50); await rejected;
      expect(cancel).toHaveBeenCalled(); expect(f.fetcher.mock.calls[0]![1].signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
    });
    it(`${operation} honors cancellation before and during fetch`, async () => {
      const f = fixture(operation), before = new AbortController(); before.abort(); await expect(f.run(before.signal)).rejects.toMatchObject(failure(operation)); expect(f.fetcher).not.toHaveBeenCalled();
      let reached!: () => void; const started = new Promise<void>(resolve => { reached = resolve; }); const during = new AbortController(); f.fetcher.mockImplementation(() => { reached(); return new Promise(() => undefined); });
      const rejected = expect(f.run(during.signal)).rejects.toMatchObject(failure(operation)); await started; during.abort(); await rejected;
      expect(f.fetcher.mock.calls[0]![1].signal!.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
    });
  }
  for (const mode of ["url", "method", "operation", "body-method", "extra-field", "duplicate", "app", "seller", "payment", "refund", "amount", "currency", "trade-no", "encoding", "signature", "hash", "stale", "future", "headers", "reason", "duplicate-biz"]) it(`rejects ${mode} command before network`, async () => {
    const f = fixture("refund"), command = f.command, fields = new URLSearchParams(command.body);
    const replaceBiz = (value: string) => command.body.replace(encodeURIComponent(fields.get("biz_content")!), encodeURIComponent(value));
    const mutations: Record<string, object> = { url: { url: url + "?method=other" }, method: { method: "GET" }, operation: { operation: "query" },
      "body-method": { body: command.body.replace("alipay.trade.refund", "alipay.trade.pay") }, "extra-field": { body: command.body + "&app_auth_token=other" }, duplicate: { body: command.body + "&app_id=other" },
      app: { body: command.body.replace("2021000000000001", "2021000000000002") }, seller: { request: { ...command.request, providerPaymentId: "other" } },
      payment: { outTradeNo: "other" }, refund: { outRequestNo: "other" }, amount: { request: { ...command.request, refundMinor: 235 } }, currency: { request: { ...command.request, currency: "USD" } },
      "trade-no": { body: replaceBiz(JSON.stringify({ trade_no: input().transactionId, out_request_no: command.outRequestNo, refund_amount: "2.34" })) },
      encoding: { body: command.body.replace("%7B", "%zz") }, signature: { body: command.body.replace(/&sign=.*/u, "&sign=bad") }, hash: { bodySha256: "0".repeat(64) },
      stale: { signedAt: new Date(alipayNow - 30001).toISOString() }, future: { signedAt: new Date(alipayNow + 1).toISOString() }, headers: { headers: { ...command.headers, Cookie: "private" } },
      reason: { body: replaceBiz(JSON.stringify({ out_trade_no: command.outTradeNo, out_request_no: command.outRequestNo, refund_amount: "2.34", refund_reason: "bad\nreason" })) },
      "duplicate-biz": { body: replaceBiz(fields.get("biz_content")!.replace('"refund_amount":"2.34"', '"refund_amount":"1.00","refund_amount":"2.34"')) } };
    const changed = { ...command, ...mutations[mode] } as AlipaySignedRefundCommand;
    const captured = { ...changed, bodySha256: mode === "hash" ? changed.bodySha256 : createHash("sha256").update(changed.body).digest("hex") };
    await expect(f.transport(captured)).rejects.toMatchObject(failure(mode === "operation" ? "query" : "refund")); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("query transport rejects refund amount or reason fields even with a valid-looking signature", async () => {
    const f = fixture(), fields = new URLSearchParams(f.command.body), biz = fields.get("biz_content")!;
    const body = f.command.body.replace(encodeURIComponent(biz), encodeURIComponent(biz.replace(/\}$/u, ',"refund_amount":"2.34"}')));
    await expect(f.transport({ ...f.command, body, bodySha256: createHash("sha256").update(body).digest("hex") })).rejects.toMatchObject(failure("query")); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("captures options and forwards only pinned request headers", async () => {
    const f = fixture(), replacement = vi.fn(); f.options.fetcher = replacement; f.options.appId = "2021000000000002"; f.options.timeoutMs = 5000;
    await f.run(); expect(replacement).not.toHaveBeenCalled(); expect(f.fetcher.mock.calls[0]![1].headers).toEqual(f.command.headers);
  });
  it("preserves split UTF-8 bytes and accepts exactly 64 KiB of authenticated JSON", async () => {
    const f = fixture(), original = bytes("query");
    f.fetcher.mockResolvedValue(response(new ReadableStream({ start(controller) { for (let i = 0; i < original.length; i += 3) controller.enqueue(original.subarray(i, i + 3)); controller.close(); } })));
    expect((await f.run()).status).toBe("succeeded");
    const empty = bytes("query", { extra: "" }), boundary = bytes("query", { extra: "x".repeat(65536 - empty.length) }), reply = response(boundary); reply.headers.set("content-length", "65536");
    expect(boundary.length).toBe(65536); f.fetcher.mockResolvedValue(reply); expect((await f.run()).status).toBe("succeeded");
  });
  it("valid HTTP cannot bypass signature or original-refund binding", async () => {
    const f = fixture(); f.fetcher.mockResolvedValue(response(bytes("query").toString().replace("2.34", "2.35"))); await expect(f.run()).rejects.toMatchObject(failure("query"));
    f.fetcher.mockResolvedValue(response(bytes("query", { out_request_no: "other" }))); await expect(f.run()).rejects.toMatchObject(failure("query")); expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it("create receipt never automatically queries or resends; explicit query uses the original refund number", async () => {
    const f = fixture("refund"); expect((await f.run()).status).toBe("query_required"); expect(f.fetcher).toHaveBeenCalledTimes(1);
    f.fetcher.mockResolvedValue(response(bytes("query"))); expect((await f.client.queryRefund(input())).status).toBe("succeeded");
    const requests = f.fetcher.mock.calls.map(([, init]) => JSON.parse(new URLSearchParams(String(init.body)).get("biz_content")!));
    expect(requests[0].out_request_no).toBe(requests[1].out_request_no); expect(requests[1]).not.toHaveProperty("refund_amount");
  });
  it.each([0, 9, 5001, NaN])("rejects invalid timeout %s", timeoutMs => {
    const f = fixture(); expect(() => createAlipayRefundClient({ ...f.options, timeoutMs })).toThrow(); expect(f.fetcher).not.toHaveBeenCalled();
  });
});
