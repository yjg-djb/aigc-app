import { constants, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createAlipayOrderQuery, type AlipayOrderQueryOptions, type AlipaySignedOrderQuery } from "../../server/integrations/alipay-order-query.ts";
import { alipayAppKeys, alipayNow, alipayVerifierOptions } from "../fixtures/alipay-app.ts";
import { alipayQueryBody, alipayQueryInput, alipayQueryResponse } from "../fixtures/alipay-query.ts";

const options = (overrides: Partial<AlipayOrderQueryOptions> = {}): AlipayOrderQueryOptions => ({ ...alipayVerifierOptions(), transport: async () => alipayQueryResponse(), ...overrides });
const query = (overrides: Record<string, unknown> = {}) => createAlipayOrderQuery(options({ transport: async () => alipayQueryResponse(JSON.stringify(alipayQueryBody(overrides))) })).queryPayment(alipayQueryInput());
describe("Alipay original-reference query protocol", () => {
  it("signs the exact sorted form and only queries the original out_trade_no", async () => {
    let sent: AlipaySignedOrderQuery | undefined;
    const client = createAlipayOrderQuery(options({ transport: async command => { sent = command; return alipayQueryResponse(); } }));
    const fact = await client.queryPayment(alipayQueryInput());
    expect(sent).toMatchObject({ method: "POST", url: "https://openapi.alipay.com/gateway.do", signedAt: new Date(alipayNow).toISOString(), headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" } });
    const fields = new URLSearchParams(sent!.body), signature = fields.get("sign")!; fields.delete("sign");
    expect([...fields.keys()]).toEqual(["app_id", "biz_content", "charset", "format", "method", "sign_type", "timestamp", "version"]);
    expect(JSON.parse(fields.get("biz_content")!)).toEqual({ out_trade_no: "98400000000040008000000000000001" });
    expect(fields.get("timestamp")).toBe("2026-09-06 23:59:30"); expect(fields.get("method")).toBe("alipay.trade.query");
    const canonical = [...fields.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => `${name}=${value}`).join("&");
    expect(verify("RSA-SHA256", Buffer.from(canonical), { key: alipayAppKeys.publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(signature, "base64"))).toBe(true);
    expect(Object.isFrozen(sent)).toBe(true); expect(Object.isFrozen(sent!.request)).toBe(true); expect(Object.isFrozen(sent!.headers)).toBe(true);
    expect(fact).toMatchObject({ status: "succeeded", amountMinor: 1234, occurredAt: "2026-09-06T15:58:00.000Z", verificationMethod: "provider_query", signatureVerified: true, failureCode: null });
  });
  it("uses next-day Beijing request time and records original payment time", async () => {
    const transport = vi.fn(async (command: AlipaySignedOrderQuery) => { expect(new URLSearchParams(command.body).get("timestamp")).toBe("2026-09-07 00:00:00"); return alipayQueryResponse(); });
    expect((await createAlipayOrderQuery(options({ now: () => Date.parse("2026-09-06T16:00:00Z"), transport })).queryPayment(alipayQueryInput())).occurredAt).toBe("2026-09-06T15:58:00.000Z");
  });
  it("accepts the standard envelope with omitted sign_type and no seller/app echo", async () => { expect((await query()).status).toBe("succeeded"); });
  it("accepts an explicit RSA2 envelope", async () => {
    const response = alipayQueryResponse();
    expect((await createAlipayOrderQuery(options({ transport: async () => ({ ...response, rawBody: Buffer.from(response.rawBody.toString().replace('"sign":', '"sign_type":"RSA2","sign":')) }) })).queryPayment(alipayQueryInput())).status).toBe("succeeded");
  });
  it("keeps an authenticated waiting response pending even before a trade number exists", async () => {
    expect(await query({ trade_status: "WAIT_BUYER_PAY", trade_no: undefined, send_pay_date: undefined })).toMatchObject({ status: "pending", occurredAt: new Date(alipayNow).toISOString(), metadata: { trade_no: null } });
  });
  it("accepts finished as an original successful payment without authorizing a refund", async () => { expect((await query({ trade_status: "TRADE_FINISHED" })).status).toBe("succeeded"); });
  it("preserves authenticated amount mismatch for the repository instead of replacing it with requested money", async () => { expect((await query({ total_amount: "9.99", buyer_pay_amount: "1.00", receipt_amount: "9.00" })).amountMinor).toBe(999); });
  it.each([["1", 100], ["0.1", 10], ["0.01", 1], ["100000000.00", 10000000000]])("parses amount %s as integer minor units", async (amount, expected) => { expect((await query({ total_amount: amount })).amountMinor).toBe(expected); });
  it("keeps buyer and original raw data out of financial metadata", async () => {
    const fact = await query({ buyer_user_id: "private-id", buyer_logon_id: "private@example.test", msg: "private-message", fund_bill_list: [{ amount: "12.34", fund_channel: "private-channel" }] });
    expect(JSON.stringify(fact)).not.toMatch(/private-|private@/u); expect(Object.isFrozen(fact)).toBe(true); expect(Object.isFrozen(fact.metadata)).toBe(true);
  });
  it("captures input and configuration before the injected exchange", async () => {
    const input = { ...alipayQueryInput() }, config = { ...options(), transport: async (command: AlipaySignedOrderQuery) => { input.amountMinor = 999; input.providerPaymentId = "changed"; expect(command.request.amountMinor).toBe(1234); return alipayQueryResponse(); } };
    const client = createAlipayOrderQuery(config); config.appId = "2021000000000002"; config.alipayPublicKeyPem = "bad";
    expect((await client.queryPayment(input)).providerPaymentId).toBe(alipayQueryInput().providerPaymentId);
  });
  it.each([
    { provider: "wechatpay" }, { providerPaymentId: "2021000000000002:2088000000000001:98400000000040008000000000000001" }, { providerPaymentId: "2021000000000001:2088000000000002:98400000000040008000000000000001" },
    { localPaymentId: "98400000-0000-4000-8000-000000000002" }, { orderId: "bad-id" }, { amountMinor: 0 }, { amountMinor: 1.1 }, { currency: "USD" },
  ])("rejects bad original query context %j before exchange", async override => {
    const transport = vi.fn(async () => alipayQueryResponse()); await expect(createAlipayOrderQuery(options({ transport })).queryPayment({ ...alipayQueryInput(), ...override })).rejects.toThrow(); expect(transport).not.toHaveBeenCalled();
  });
  it.each([
    { code: "40004", sub_code: "ACQ.TRADE_NOT_EXIST" }, { code: "20000" }, { code: "10000", sub_code: "isv.invalid-signature" }, { out_trade_no: "98400000000040008000000000000002" },
    { app_id: "foreign-app" }, { seller_id: "foreign-seller" }, { auth_app_id: "foreign-app" }, { currency: "USD" }, { charset: "gbk" }, { trade_status: "UNKNOWN" },
    { trade_no: undefined }, { trade_no: "invalid" }, { send_pay_date: undefined }, { send_pay_date: "2026-02-30 10:00:00" }, { send_pay_date: "2026-09-06 24:00:00" },
    { send_pay_date: "2026-09-07 00:05:00" }, { trade_status: "WAIT_BUYER_PAY" }, { total_amount: 12.34 }, { total_amount: "1e2" }, { total_amount: "1.234" }, { total_amount: "-1" }, { total_amount: "0" }, { total_amount: "01.00" },
  ])("keeps unusable signed query response %j unconfirmed", async override => { await expect(query(override)).rejects.toMatchObject({ code: "ALIPAY_ORDER_QUERY_UNCONFIRMED", retryable: true }); });
  it.each([{ trade_status: "TRADE_CLOSED" }, { refund_amount: "1.00" }, { refund_fee: "0" }, { out_biz_no: "" }, { gmt_refund: "2026-09-06 23:58:30" }])("requires dedicated review for closed/refund response %j", async override => { await expect(query(override)).rejects.toMatchObject({ code: "ALIPAY_ORDER_QUERY_REVIEW_REQUIRED" }); });
  it("authenticates exact response bytes, including nested sign strings and whitespace", async () => {
    const raw = JSON.stringify(alipayQueryBody({ ext_infos: { sign: 'x"y', values: [1, true, null] } }), null, 2), response = alipayQueryResponse(raw);
    expect((await createAlipayOrderQuery(options({ transport: async () => response })).queryPayment(alipayQueryInput())).status).toBe("succeeded");
    const altered = { ...response, rawBody: Buffer.from(JSON.stringify(JSON.parse(response.rawBody.toString()))) };
    await expect(createAlipayOrderQuery(options({ transport: async () => altered })).queryPayment(alipayQueryInput())).rejects.toThrow();
  });
  it("rejects wrong key, PSS padding and unsigned raw amount mutation", async () => {
    const response = alipayQueryResponse();
    for (const value of [alipayQueryResponse(undefined, alipayAppKeys.privateKey), alipayQueryResponse(undefined, undefined, constants.RSA_PKCS1_PSS_PADDING), { ...response, rawBody: Buffer.from(response.rawBody.toString().replace('12.34', '99.99')) }]) await expect(createAlipayOrderQuery(options({ transport: async () => value })).queryPayment(alipayQueryInput())).rejects.toThrow();
  });
  it.each(["RSA", "rsa2", null])("does not negotiate response algorithm %s", async signType => {
    const response = alipayQueryResponse(), rawBody = Buffer.from(response.rawBody.toString().replace('"sign":', `"sign_type":${JSON.stringify(signType)},"sign":`));
    await expect(createAlipayOrderQuery(options({ transport: async () => ({ ...response, rawBody }) })).queryPayment(alipayQueryInput())).rejects.toThrow();
  });
  it("rejects signed duplicate keys, wrong envelopes and oversized/invalid UTF-8", async () => {
    const duplicate = alipayQueryResponse(JSON.stringify(alipayQueryBody()).replace('"code":"10000"', '"code":"40004","code":"10000"'));
    for (const response of [duplicate, { statusCode: 200, rawBody: Buffer.from('{"error_response":{"code":"40004"}}') }, { statusCode: 200, rawBody: Buffer.alloc(65537, 97) }, { statusCode: 200, rawBody: Buffer.from([0xff]) }]) await expect(createAlipayOrderQuery(options({ transport: async () => response })).queryPayment(alipayQueryInput())).rejects.toThrow();
  });
  it.each([302, 400, 429, 500])("does not turn HTTP %s into a payment state", async statusCode => { await expect(createAlipayOrderQuery(options({ transport: async () => ({ ...alipayQueryResponse(), statusCode }) })).queryPayment(alipayQueryInput())).rejects.toThrow(); });
  it("does not retry failed transport or expose its sensitive message", async () => {
    const transport = vi.fn(async () => { throw new Error("private-key-and-payload"); });
    await expect(createAlipayOrderQuery(options({ transport })).queryPayment(alipayQueryInput())).rejects.toMatchObject({ code: "ALIPAY_ORDER_QUERY_UNCONFIRMED", message: "支付宝原交易查询未取得可用结果" }); expect(transport).toHaveBeenCalledTimes(1);
  });
  it("honors pre-abort and discards a result returned after abort", async () => {
    const controller = new AbortController(), transport = vi.fn(async (_command: AlipaySignedOrderQuery, signal?: AbortSignal) => { expect(signal).toBe(controller.signal); controller.abort(); return alipayQueryResponse(); });
    await expect(createAlipayOrderQuery(options({ transport })).queryPayment(alipayQueryInput(), controller.signal)).rejects.toThrow();
    await expect(createAlipayOrderQuery(options({ transport })).queryPayment(alipayQueryInput(), controller.signal)).rejects.toThrow(); expect(transport).toHaveBeenCalledTimes(1);
  });
  it.each([-1, 30001])("discards clock reversal or an exchange taking %s ms", async delta => {
    let at = alipayNow;
    await expect(createAlipayOrderQuery(options({ now: () => at, transport: async () => { at += delta; return alipayQueryResponse(); } })).queryPayment(alipayQueryInput())).rejects.toThrow();
  });
  it("does not claim independent signed freshness for a repeated response", async () => {
    let at = alipayNow; const client = createAlipayOrderQuery(options({ now: () => at })), first = await client.queryPayment(alipayQueryInput()); at += 60000;
    const second = await client.queryPayment(alipayQueryInput()); expect(second.payloadHash).toBe(first.payloadHash); expect(second.providerEventId).not.toBe(first.providerEventId); expect(second.metadata.response_freshness).toBe("trusted_direct_exchange"); expect(second.occurredAt).toBe(first.occurredAt);
  });
  it("requires valid RSA keys and injected transport before use", () => {
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    for (const override of [{ alipayPublicKeyPem: "bad" }, { appPrivateKeyPem: "bad" }, { alipayPublicKeyPem: ec.publicKey.export({ type: "spki", format: "pem" }).toString() }]) expect(() => createAlipayOrderQuery(options(override))).toThrow();
    expect(() => createAlipayOrderQuery(options({ transport: undefined }))).toThrow();
  });
});
