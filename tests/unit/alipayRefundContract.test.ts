import { constants, createHash, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createAlipayRefundProtocol, createAlipayRefundSigner, type AlipayRefundRequest, type AlipaySignedRefundCommand } from "../../server/integrations/alipay-refund.ts";
import { alipayAppKeys, alipayNow, alipayPlatformKeys, alipayVerifierOptions } from "../fixtures/alipay-app.ts";
import { alipayQueryInput } from "../fixtures/alipay-query.ts";

const request = (): AlipayRefundRequest => ({ ...alipayQueryInput(), localRefundId: "98700000-0000-4000-8000-000000000001", transactionId: "2026090622001400000000000001", totalMinor: 1234, refundMinor: 234, currency: "CNY" });
const out = request().localPaymentId.replaceAll("-", ""), refundNo = request().localRefundId.replaceAll("-", "");
function body(operation: "refund" | "query", change: Record<string, unknown> = {}) {
  return { code: "10000", msg: "Success", out_trade_no: out, trade_no: request().transactionId,
    ...(operation === "query" ? { out_request_no: refundNo, total_amount: "12.34", refund_amount: "2.34", refund_status: "REFUND_SUCCESS", gmt_refund_pay: "2026-09-06 23:58:00" } : { refund_fee: "2.34", fund_change: "Y" }), ...change };
}
function response(operation: "refund" | "query", value: unknown = body(operation), key: KeyObject = alipayPlatformKeys.privateKey, padding = constants.RSA_PKCS1_PADDING) {
  const raw = typeof value === "string" ? value : JSON.stringify(value), signature = sign("RSA-SHA256", Buffer.from(raw), { key, padding }).toString("base64");
  return { statusCode: 200, rawBody: Buffer.from(`{"${operation === "query" ? "alipay_trade_fastpay_refund_query_response" : "alipay_trade_refund_response"}":${raw},"sign":${JSON.stringify(signature)}}`) };
}
function fixture(operation: "refund" | "query" = "query", change: Record<string, unknown> = {}) {
  const transport = vi.fn(async (command: AlipaySignedRefundCommand) => { expect(command.operation).toBe(operation); return response(operation, body(operation, change)); });
  return { transport, protocol: createAlipayRefundProtocol({ ...alipayVerifierOptions(), transport }) };
}

describe("Alipay original-refund protocol candidate", () => {
  for (const operation of ["refund", "query"] as const) it(`signs exact ${operation} fields with RSA2 and a single original payment identifier`, () => {
    const signer = createAlipayRefundSigner(alipayVerifierOptions()), command = operation === "refund" ? signer.prepareRefund(request(), "原路退款 & 核对") : signer.prepareQuery(request());
    const fields = new URLSearchParams(command.body), signature = fields.get("sign")!; fields.delete("sign");
    expect(verify("RSA-SHA256", Buffer.from([...fields.entries()].map(([key, value]) => `${key}=${value}`).join("&")), { key: alipayAppKeys.publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(signature, "base64"))).toBe(true);
    expect(JSON.parse(fields.get("biz_content")!)).toEqual({ out_trade_no: out, out_request_no: refundNo, ...(operation === "refund" ? { refund_amount: "2.34", refund_reason: "原路退款 & 核对" } : {}) });
    expect(fields.get("method")).toBe(operation === "refund" ? "alipay.trade.refund" : "alipay.trade.fastpay.refund.query"); expect(fields.get("timestamp")).toBe("2026-09-06 23:59:30");
    expect(command.url).toBe("https://openapi.alipay.com/gateway.do"); expect(command.method).toBe("POST"); expect(Object.isFrozen(command.request)).toBe(true);
    expect(command.bodySha256).toBe(createHash("sha256").update(command.body).digest("hex"));
  });
  it("keeps one refund number across re-signing and separates partial refunds", () => {
    const first = createAlipayRefundSigner(alipayVerifierOptions()), second = createAlipayRefundSigner({ ...alipayVerifierOptions(), now: () => alipayNow + 60000 });
    expect(first.prepareRefund(request()).outRequestNo).toBe(second.prepareQuery(request()).outRequestNo);
    expect(first.prepareRefund(request()).body).not.toBe(second.prepareRefund(request()).body);
    expect(first.prepareRefund({ ...request(), localRefundId: "98700000-0000-4000-8000-000000000002" }).outRequestNo).not.toBe(refundNo);
  });
  it("captures immutable configuration and strips caller destinations and extra payment identifiers", () => {
    const config = alipayVerifierOptions(), signer = createAlipayRefundSigner(config), input = { ...request(), trade_no: "attacker", refund_account: "attacker", out_request_no: "attacker" };
    config.appId = "2021000000000002"; const command = signer.prepareRefund(input); input.refundMinor = 1;
    expect(command.request.refundMinor).toBe(234); expect(command.body).not.toContain("attacker"); expect(new URLSearchParams(command.body).get("app_id")).toBe("2021000000000001");
  });
  for (const change of [{ localRefundId: "bad" }, { localPaymentId: "bad" }, { orderId: "bad" }, { transactionId: "not-a-trade" }, { providerPaymentId: "other" },
    { totalMinor: 0 }, { refundMinor: 0 }, { refundMinor: -1 }, { refundMinor: 1.01 }, { refundMinor: 1235 }, { totalMinor: 10_000_000_001 }, { currency: "USD" }]) {
    it(`rejects invalid refund binding ${JSON.stringify(change)}`, () => {
      const signer = createAlipayRefundSigner(alipayVerifierOptions());
      expect(() => signer.prepareRefund({ ...request(), ...change } as AlipayRefundRequest)).toThrow(); expect(() => signer.prepareQuery({ ...request(), ...change } as AlipayRefundRequest)).toThrow();
    });
  }
  for (const reason of ["", " trailing ", "a\n", "中".repeat(86), "\ud800"]) it(`rejects invalid refund reason ${JSON.stringify(reason)}`, () => {
    expect(() => createAlipayRefundSigner(alipayVerifierOptions()).prepareRefund(request(), reason)).toThrow();
  });
  for (const change of [{ keyMode: "certificate" }, { sellerId: "other" }, { appId: "bad" }, { appPrivateKeyPem: "secret" }, { alipayPublicKeyPem: "secret" }, { transport: undefined }]) {
    it(`rejects bad protocol configuration ${Object.keys(change)[0]}`, () => {
      expect(() => createAlipayRefundProtocol({ ...alipayVerifierOptions(), transport: async () => response("query"), ...change } as Parameters<typeof createAlipayRefundProtocol>[0])).toThrow();
    });
  }
  it("rejects weak RSA keys", () => {
    const weak = generateKeyPairSync("rsa", { modulusLength: 1024 });
    expect(() => createAlipayRefundSigner({ ...alipayVerifierOptions(), appPrivateKeyPem: weak.privateKey.export({ type: "pkcs8", format: "pem" }).toString() })).toThrow();
    expect(() => createAlipayRefundProtocol({ ...alipayVerifierOptions(), alipayPublicKeyPem: weak.publicKey.export({ type: "spki", format: "pem" }).toString(), transport: async () => response("query") })).toThrow();
  });
  for (const fund_change of ["Y", "N", undefined]) it(`create fund_change=${String(fund_change)} requires an original-refund query`, async () => {
    const f = fixture("refund", { fund_change, refund_fee: "10.00" });
    expect(await f.protocol.requestRefund(request())).toMatchObject({ status: "query_required", cumulativeRefundMinor: 1000, refundMinor: 234, succeededAt: null }); expect(f.transport).toHaveBeenCalledTimes(1);
  });
  it("accepts only the signed query's matching per-request success and actual optional time", async () => {
    const f = fixture(), result = await f.protocol.queryRefund(request()); expect(result).toMatchObject({ status: "succeeded", refundMinor: 234, totalMinor: 1234, succeededAt: "2026-09-06T15:58:00.000Z", cumulativeRefundMinor: null });
    expect(result.payloadHash).toMatch(/^[a-f0-9]{64}$/u); expect(result.signatureKeySha256).toMatch(/^[a-f0-9]{64}$/u); expect(Object.isFrozen(result)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("buyer_logon_id");
    expect((await fixture("query", { gmt_refund_pay: undefined }).protocol.queryRefund(request())).succeededAt).toBeNull();
  });
  for (const change of [{ out_trade_no: "other" }, { trade_no: "other" }, { out_request_no: "other" }, { out_request_no: undefined }, { total_amount: "12.35" }, { refund_amount: "10.00" },
    { refund_amount: 2.34 }, { refund_amount: "02.34" }, { refund_amount: "2.340" }, { refund_amount: "2.34e0" }, { refund_status: undefined }, { refund_status: "PROCESSING" },
    { code: "40004" }, { sub_code: "ACQ.SYSTEM_ERROR" }, { app_id: "other" }, { seller_id: "other" }, { auth_app_id: "other" }, { currency: "USD" },
    { gmt_refund_pay: "2026-02-30 12:00:00" }, { gmt_refund_pay: "2026-09-07 00:05:00" }]) it(`query never confirms mismatched or uncertain result ${JSON.stringify(change)}`, async () => {
      await expect(fixture("query", change).protocol.queryRefund(request())).rejects.toMatchObject({ code: "ALIPAY_REFUND_QUERY_UNCONFIRMED", recovery: "query_original_refund" });
    });
  for (const change of [{ refund_fee: "12.35" }, { refund_fee: "0.01" }, { fund_change: "maybe" }, { out_request_no: "other" }, { refund_fee: undefined }]) it(`create rejects inconsistent aggregate or original key ${JSON.stringify(change)}`, async () => {
    await expect(fixture("refund", change).protocol.requestRefund(request())).rejects.toMatchObject({ code: "ALIPAY_REFUND_OUTCOME_UNKNOWN", retryable: false });
  });
  for (const mode of ["wrong-key", "pss", "tamper", "duplicate", "duplicate-escaped", "envelope-extra", "wrong-envelope", "bad-utf8", "oversize", "unsigned"]) it(`rejects ${mode} original response`, async () => {
    let value = response("query");
    if (mode === "wrong-key") value = response("query", body("query"), alipayAppKeys.privateKey);
    if (mode === "pss") value = response("query", body("query"), alipayPlatformKeys.privateKey, constants.RSA_PKCS1_PSS_PADDING);
    if (mode === "tamper") value.rawBody = Buffer.from(value.rawBody.toString().replace('"2.34"', '"2.35"'));
    if (mode === "duplicate" || mode === "duplicate-escaped") value = response("query", JSON.stringify(body("query")).replace('"code":"10000"', mode === "duplicate" ? '"code":"40004","code":"10000"' : '"co\\u0064e":"40004","code":"10000"'));
    if (mode === "envelope-extra") value.rawBody = Buffer.from(value.rawBody.toString().replace(/^\{/u, '{"certificate":"other",'));
    if (mode === "wrong-envelope") value = response("refund");
    if (mode === "bad-utf8") value.rawBody = Buffer.from([255, 254]);
    if (mode === "oversize") value.rawBody = Buffer.alloc(65537);
    if (mode === "unsigned") value.rawBody = Buffer.from(JSON.stringify({ alipay_trade_fastpay_refund_query_response: body("query") }));
    const protocol = createAlipayRefundProtocol({ ...alipayVerifierOptions(), transport: async () => value });
    await expect(protocol.queryRefund(request())).rejects.toMatchObject({ code: "ALIPAY_REFUND_QUERY_UNCONFIRMED" });
  });
  for (const operation of ["refund", "query"] as const) it(`${operation} transport failure does not retry or leak diagnostics`, async () => {
    const transport = vi.fn(async () => { throw new Error("private-provider-diagnostic"); }), protocol = createAlipayRefundProtocol({ ...alipayVerifierOptions(), transport });
    const promise = operation === "refund" ? protocol.requestRefund(request()) : protocol.queryRefund(request());
    await expect(promise).rejects.toMatchObject({ recovery: "query_original_refund", retryable: operation === "query" });
    await expect(promise).rejects.not.toThrow("private-provider-diagnostic"); expect(transport).toHaveBeenCalledTimes(1);
  });
  for (const mode of ["aborted-before", "aborted-after", "late", "backward", "http-error"]) it(`rejects ${mode} exchange`, async () => {
    let at = alipayNow; const abort = new AbortController(); if (mode === "aborted-before") abort.abort();
    const transport = vi.fn(async () => { if (mode === "aborted-after") abort.abort(); if (mode === "late") at += 30001; if (mode === "backward") at--; return { ...response("query"), statusCode: mode === "http-error" ? 503 : 200 }; });
    const protocol = createAlipayRefundProtocol({ ...alipayVerifierOptions(), now: () => at, transport });
    await expect(protocol.queryRefund(request(), abort.signal)).rejects.toMatchObject({ code: "ALIPAY_REFUND_QUERY_UNCONFIRMED" }); expect(transport).toHaveBeenCalledTimes(mode === "aborted-before" ? 0 : 1);
  });
});
