// @vitest-environment node
import { randomUUID, verify } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createWechatpayRefundClient, createWechatpayRefundSigner, type WechatpayRefundRequest, type WechatpayRefundClientOptions } from "../../server/integrations/wechatpay-refund.ts";
import { createWechatpayPaymentReference } from "../../server/integrations/wechatpay-payment-fact.ts";
import { readWechatpayHttpResponse } from "../../server/integrations/wechatpay-http-response.ts";
import { createWechatpayQueryFixture } from "../fixtures/wechatpay-query.ts";

function setup() {
  const f = createWechatpayQueryFixture(), paymentId = randomUUID(), refundId = randomUUID();
  const input: WechatpayRefundRequest = { localRefundId: refundId, localPaymentId: paymentId, orderId: randomUUID(),
    providerPaymentId: createWechatpayPaymentReference(f.options.merchantId, paymentId).providerPaymentId,
    transactionId: "420000000000000000000001", totalMinor: 10000, refundMinor: 5000, currency: "CNY" };
  const body = { refund_id: "500000000000000000000001", out_refund_no: refundId.replaceAll("-", ""),
    out_trade_no: paymentId.replaceAll("-", ""), transaction_id: input.transactionId, status: "PROCESSING", channel: "ORIGINAL",
    create_time: new Date(f.now - 2000).toISOString(), user_received_account: "Synthetic private destination",
    amount: { total: 10000, refund: 5000, payer_total: 8000, payer_refund: 4000, discount_refund: 1000, settlement_total: 9000, settlement_refund: 4500, currency: "CNY" } };
  const fetcher = vi.fn<WechatpayRefundClientOptions["fetcher"]>(async url => {
    const signed = f.response(body), response = new Response(new Uint8Array(signed.rawBody), { status: 200, headers: signed.headers });
    Object.defineProperty(response, "url", { value: url }); return response;
  });
  const options: WechatpayRefundClientOptions = { ...f.options, notifyUrl: "https://merchant.example.test/refunds/wechatpay", nonce: () => "syntheticRefundNonce", fetcher, timeoutMs: 5000 };
  return { f, input, body, fetcher, options, client: createWechatpayRefundClient(options) };
}
it("signs exact refund POST bytes and original refund GET with a stable local refund number", () => {
  const s = setup(), signer = createWechatpayRefundSigner(s.options);
  for (const command of [signer.prepareRefund(s.input, "退货退款"), signer.prepareQuery(s.input)]) {
    const fields = Object.fromEntries([...command.headers.Authorization!.matchAll(/([a-z_]+)="([^"]*)"/gu)].map(match => [match[1], match[2]]));
    const message = `${command.method}\n${command.path}\n${fields.timestamp}\n${fields.nonce_str}\n${command.body}\n`;
    expect(verify("RSA-SHA256", Buffer.from(message), s.f.merchantPublicKey, Buffer.from(fields.signature!, "base64"))).toBe(true);
    expect(verify("RSA-SHA256", Buffer.from(message + " "), s.f.merchantPublicKey, Buffer.from(fields.signature!, "base64"))).toBe(false);
    expect(fields.mchid).toBe(s.options.merchantId); expect(Object.isFrozen(command.request)).toBe(true);
    expect(command.outRefundNo).toBe(s.input.localRefundId.replaceAll("-", ""));
  }
  const post = signer.prepareRefund(s.input, "退货退款"), get = signer.prepareQuery(s.input);
  expect(JSON.parse(post.body)).toEqual({ transaction_id: s.input.transactionId, out_refund_no: post.outRefundNo, reason: "退货退款",
    notify_url: s.options.notifyUrl, amount: { refund: 5000, total: 10000, currency: "CNY" } });
  expect(get.body).toBe(""); expect(get.path).toBe(`${post.path}/${post.outRefundNo}`);
  expect(createWechatpayRefundSigner(s.options).prepareRefund(s.input, "退货退款").bodySha256).toBe(post.bodySha256);
  expect(s.fetcher).not.toHaveBeenCalled();
});
it.each([
  { localRefundId: "../refund" }, { localPaymentId: randomUUID() }, { orderId: "bad" }, { transactionId: "" },
  { providerPaymentId: "999999:bad" }, { totalMinor: 0 }, { refundMinor: 0 }, { refundMinor: 10001 },
  { refundMinor: 0.1 }, { totalMinor: 2147483648 }, { currency: "USD" }, { expectedRefundId: "../wrong" },
])("rejects invalid or mismatched input before dispatch %j", async patch => {
  const s = setup(), input = { ...s.input, ...patch } as WechatpayRefundRequest;
  await expect(s.client.requestRefund(input)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_INPUT_INVALID" });
  await expect(s.client.queryRefund(input)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_INPUT_INVALID" });
  expect(s.fetcher).not.toHaveBeenCalled();
});
it.each(["", " trailing ", "中".repeat(27), "line\nbreak", "\ud800"])("rejects invalid/over-byte-budget reasons %j", async reason => {
  const s = setup(); await expect(s.client.requestRefund(s.input, reason)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_INPUT_INVALID" }); expect(s.fetcher).not.toHaveBeenCalled();
});
it.each([{ notifyUrl: "http://merchant.example.test/refund" }, { notifyUrl: "https://merchant.example.test/refund?q=1" },
  { merchantId: "1\n" }, { merchantCertificateSerial: "bad" }, { merchantPrivateKeyPem: "secret" }, { timeoutMs: 0 }, { timeoutMs: 5001 }])("rejects bad configuration %j", patch => {
  const s = setup(); expect(() => createWechatpayRefundClient({ ...s.options, ...patch })).toThrow(); expect(s.fetcher).not.toHaveBeenCalled();
});
it("returns an authenticated acceptance, with no success settlement or sensitive destination", async () => {
  const s = setup(), result = await s.client.requestRefund(s.input, "中".repeat(26));
  expect(result).toMatchObject({ kind: "accepted", observation: { status: "PROCESSING", refundMinor: 5000, payerRefundMinor: 4000, merchantId: s.options.merchantId } });
  expect(JSON.stringify(result)).not.toContain("Synthetic private destination");
  const [url, init] = s.fetcher.mock.calls[0]!;
  expect(url).toBe("https://api.mch.weixin.qq.com/v3/refund/domestic/refunds");
  expect(init).toMatchObject({ method: "POST", redirect: "error", credentials: "omit", cache: "no-store" }); expect(s.fetcher).toHaveBeenCalledTimes(1);
});
it.each(["SUCCESS", "PROCESSING", "CLOSED", "ABNORMAL"])("preserves query state %s without inventing a generic refund fact", async status => {
  const s = setup(); s.body.status = status;
  if (status === "SUCCESS") Object.assign(s.body, { success_time: new Date(s.f.now - 1000).toISOString() });
  const result = await s.client.queryRefund({ ...s.input, expectedRefundId: s.body.refund_id });
  expect(result).toMatchObject({ kind: "observed", observation: { status, channel: "ORIGINAL" } });
  expect(s.fetcher.mock.calls[0]![1].body).toBeUndefined(); expect(s.fetcher.mock.calls[0]![1].method).toBe("GET");
  expect(result.observation.succeededAt === null).toBe(status !== "SUCCESS");
});
it("even a SUCCESS in POST remains an acceptance receipt requiring reconciliation", async () => {
  const s = setup(); Object.assign(s.body, { status: "SUCCESS", success_time: new Date(s.f.now - 1000).toISOString() });
  expect(await s.client.requestRefund(s.input)).toMatchObject({ kind: "accepted", observation: { status: "SUCCESS" } });
});
it.each(["BALANCE", "OTHER_BALANCE", "OTHER_BANKCARD"])("retains non-original destination %s for later explicit handling", async channel => {
  const s = setup(); s.body.channel = channel; expect((await s.client.queryRefund(s.input)).observation.channel).toBe(channel);
});
it.each([
  { out_refund_no: randomUUID().replaceAll("-", "") }, { out_trade_no: randomUUID().replaceAll("-", "") }, { transaction_id: "another" },
  { refund_id: "" }, { mchid: "999999" }, { status: "UNKNOWN" }, { channel: "UNKNOWN" },
  { create_time: "2026-02-30T00:00:00Z" }, { create_time: "2026-01-01T25:00:00Z" },
  { status: "SUCCESS" }, { success_time: "2026-01-01T00:00:00Z" },
])("rejects signed but unusable refund identity/state/time %j", async patch => {
  const s = setup(); Object.assign(s.body, patch);
  await expect(s.client.queryRefund(s.input)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_QUERY_UNCONFIRMED", retryable: true });
  expect(s.fetcher).toHaveBeenCalledTimes(1);
});
it.each([{ total: 10001 }, { refund: 4000 }, { currency: "USD" }, { payer_total: -1 }, { payer_refund: 8001 },
  { discount_refund: 999 }, { settlement_total: 10001 }, { settlement_refund: 5001 }, { payer_refund: "4000" }])("rejects signed amount inconsistency %j", async patch => {
  const s = setup(); Object.assign(s.body.amount, patch);
  await expect(s.client.requestRefund(s.input)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_OUTCOME_UNKNOWN", retryable: false });
  expect(s.fetcher).toHaveBeenCalledTimes(1);
});
it("rejects a changed known provider refund ID", async () => {
  const s = setup(); await expect(s.client.queryRefund({ ...s.input, expectedRefundId: "500different" })).rejects.toMatchObject({ code: "WECHATPAY_REFUND_QUERY_UNCONFIRMED" });
});
it("captures caller and config values before the asynchronous network boundary", async () => {
  const s = setup(), original = s.fetcher.getMockImplementation()!;
  s.fetcher.mockImplementation(async (url, init) => { Object.assign(s.input, { refundMinor: 1, transactionId: "changed" }); Object.assign(s.options, { merchantId: "999" }); return original(url, init); });
  expect((await s.client.requestRefund(s.input)).observation.refundMinor).toBe(5000);
});
it.each(["body", "key", "stale", "http", "redirect", "origin"])("rejects untrusted response %s without retrying POST", async mutation => {
  const s = setup(); s.fetcher.mockImplementation(async url => {
    const response = s.f.response(s.body, mutation === "stale" ? s.f.now - 301000 : s.f.now);
    if (mutation === "key") response.headers["Wechatpay-Serial"] = "PUB_KEY_ID_999";
    const raw = mutation === "body" ? Buffer.concat([response.rawBody, Buffer.from(" ")]) : response.rawBody;
    const result = new Response(new Uint8Array(raw), { status: mutation === "http" ? 404 : 200, headers: response.headers });
    Object.defineProperty(result, "url", { value: mutation === "origin" ? "https://evil.example.test" : url });
    if (mutation === "redirect") Object.defineProperty(result, "redirected", { value: true }); return result;
  });
  await expect(s.client.requestRefund(s.input)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_OUTCOME_UNKNOWN", recovery: "query_original_refund" }); expect(s.fetcher).toHaveBeenCalledTimes(1);
});
it("a missing original refund query cannot authorize a new POST", async () => {
  const s = setup(); s.fetcher.mockImplementation(async url => { const response = new Response('{"code":"RESOURCE_NOT_EXISTS"}', { status: 404 }); Object.defineProperty(response, "url", { value: url }); return response; });
  await expect(s.client.queryRefund(s.input)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_QUERY_UNCONFIRMED" });
  expect(s.fetcher).toHaveBeenCalledTimes(1); expect(s.fetcher.mock.calls[0]![1].method).toBe("GET");
});
it("stops before IO on an already aborted signal", async () => {
  const s = setup(), signal = AbortSignal.abort(); await expect(s.client.requestRefund(s.input, undefined, signal)).rejects.toThrow();
  await expect(s.client.queryRefund(s.input, signal)).rejects.toThrow(); expect(s.fetcher).not.toHaveBeenCalled();
});
it("bounds a provider that never responds and does not retry", async () => {
  const s = setup(); s.fetcher.mockImplementation(() => new Promise(() => {}));
  await expect(createWechatpayRefundClient({ ...s.options, timeoutMs: 20 }).requestRefund(s.input)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_OUTCOME_UNKNOWN" });
  expect(s.fetcher).toHaveBeenCalledTimes(1); expect(s.fetcher.mock.calls[0]![1].signal?.aborted).toBe(true);
});
it("cancels an in-flight query with no subsequent creation", async () => {
  const s = setup(), controller = new AbortController(); s.fetcher.mockImplementation(async () => { controller.abort(); return new Promise(() => {}); });
  await expect(s.client.queryRefund(s.input, controller.signal)).rejects.toThrow(); expect(s.fetcher).toHaveBeenCalledTimes(1);
});
it("enforces the refund response size limit", async () => {
  const s = setup(); s.fetcher.mockImplementation(async url => { const result = new Response("oversized", { headers: { "content-length": "1048577" } }); Object.defineProperty(result, "url", { value: url }); return result; });
  await expect(s.client.queryRefund(s.input)).rejects.toThrow(); expect(s.fetcher).toHaveBeenCalledTimes(1);
});
it.each(["/v3/refund/domestic/refunds/../other", "/v3/refund/domestic/refunds?x=1", "/v3/refund/domestic/refunds/" + "a".repeat(32) + "?mchid=1"])("shared HTTP boundary refuses refund path escape %s", async path => {
  const s = setup(); await expect(readWechatpayHttpResponse(s.options, path, { method: "GET", headers: {} }, () => new Error("blocked"))).rejects.toThrow("blocked"); expect(s.fetcher).not.toHaveBeenCalled();
});
