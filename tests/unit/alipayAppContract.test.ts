import { constants, createHash, generateKeyPairSync, verify } from "node:crypto";
import { expect, it } from "vitest";
import { createAlipayAppOrderSigner, alipayReference } from "../../server/integrations/alipay-app-order.ts";
import { createAlipayAppResultVerifier } from "../../server/integrations/alipay-app-result.ts";
import { alipaySignedJson } from "../../server/integrations/alipay-signed-json.ts";
import { alipayAppKeys, alipayInput, alipayNow, alipayOptions, alipayResult, alipayResultBody, alipayVerifierOptions } from "../fixtures/alipay-app.ts";

it("signs sorted original values with RSA2, then encodes each value exactly once", () => {
  const subject = '定制商品 &x=1+% "款式"', result = createAlipayAppOrderSigner(alipayOptions()).prepareIntent(alipayInput(), subject), fields = Object.fromEntries(new URLSearchParams(result.orderString));
  const biz = { out_trade_no: alipayInput().localPaymentId.replaceAll("-", ""), total_amount: "12.34", subject, product_code: "QUICK_MSECURITY_PAY", seller_id: alipayOptions().sellerId, time_expire: "2026-09-07 00:09" };
  expect(fields).toMatchObject({ app_id: alipayOptions().appId, method: "alipay.trade.app.pay", charset: "utf-8", sign_type: "RSA2", timestamp: "2026-09-06 23:59:30", version: "1.0", notify_url: alipayOptions().notifyUrl, biz_content: JSON.stringify(biz) });
  const canonical = `app_id=${fields.app_id}&biz_content=${JSON.stringify(biz)}&charset=utf-8&method=alipay.trade.app.pay&notify_url=${alipayOptions().notifyUrl}&sign_type=RSA2&timestamp=2026-09-06 23:59:30&version=1.0`;
  expect(verify("RSA-SHA256", Buffer.from(canonical), { key: alipayAppKeys.publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(fields.sign!, "base64"))).toBe(true);
  expect(result.orderString).toContain('%26x%3D1%2B%25'); expect(result.orderStringSha256).toBe(createHash("sha256").update(result.orderString).digest("hex"));
  expect(result).not.toHaveProperty("prepayId"); expect(result).not.toHaveProperty("status"); expect(JSON.stringify(result)).not.toContain("PRIVATE KEY");
});
it("captures immutable input and config and retains application/seller scoped references", () => {
  const config = alipayOptions(), request = alipayInput(), signer = createAlipayAppOrderSigner(config), command = signer.prepareIntent(request, "测试商品");
  Object.assign(config, { appId: "2021000000000002", sellerId: "2088000000000002", appPrivateKeyPem: "broken" }); Object.assign(request, { amountMinor: 999 });
  expect(command.request.amountMinor).toBe(1234); expect(signer.prepareIntent(alipayInput(), "测试商品").reference).toEqual(command.reference);
  expect(alipayReference(config, request.localPaymentId).providerPaymentId).not.toBe(command.reference.providerPaymentId);
  for (const value of [command, command.request, command.reference]) expect(Object.isFrozen(value)).toBe(true);
});
it("floors the absolute expiry to channel minute precision without extending it", () => {
  const result = createAlipayAppOrderSigner(alipayOptions()).prepareIntent(alipayInput(), "测试商品");
  expect(result.effectiveExpiresAt).toBe("2026-09-06T16:09:00.000Z"); expect(Date.parse(result.effectiveExpiresAt)).toBeLessThan(Date.parse(result.request.expiresAt!));
});
it.each([[1, "0.01"], [100, "1.00"], [101, "1.01"], [10_000_000_000, "100000000.00"]])("preserves exact integer minor units %s", (amountMinor, total) => {
  const result = createAlipayAppOrderSigner(alipayOptions()).prepareIntent({ ...alipayInput(), amountMinor: Number(amountMinor) }, "测试商品");
  expect(JSON.parse(new URLSearchParams(result.orderString).get("biz_content")!).total_amount).toBe(total);
});
it.each([0, -1, 1.5, NaN, Infinity, "100", 10_000_000_001])("rejects unsupported amount %j", amountMinor => {
  expect(() => createAlipayAppOrderSigner(alipayOptions()).prepareIntent({ ...alipayInput(), amountMinor: amountMinor as number }, "测试商品")).toThrow();
});
it.each([{ provider: "wechatpay" }, { currency: "USD" }, { localPaymentId: "wrong" }, { orderId: "wrong" }, { idempotencyKey: "wrong" }, { expiresAt: null }, { expiresAt: "2026-02-30T00:00:00.000Z" }, { orderNo: " " }])("rejects invalid intent %j", override => {
  expect(() => createAlipayAppOrderSigner(alipayOptions()).prepareIntent({ ...alipayInput(), ...override }, "测试商品")).toThrow();
});
it.each(["", " leading", "中".repeat(43), "a\nb", "a\u0000b", "\ud800"])("rejects invalid subject %j", subject => {
  expect(() => createAlipayAppOrderSigner(alipayOptions()).prepareIntent(alipayInput(), subject)).toThrow();
});
it.each([0, 59999, 86400001])("rejects unsupported deadline %i milliseconds away", delta => {
  expect(() => createAlipayAppOrderSigner(alipayOptions()).prepareIntent({ ...alipayInput(), expiresAt: new Date(alipayNow + delta).toISOString() }, "测试商品")).toThrowError(expect.objectContaining({ code: "ALIPAY_APP_ORDER_EXPIRY_INVALID" }));
});
it.each([NaN, -1, 1.5, 9e15])("rejects invalid signing clock %j", at => {
  expect(() => createAlipayAppOrderSigner({ ...alipayOptions(), now: () => at }).prepareIntent(alipayInput(), "测试商品")).toThrow();
});
it.each([{ appId: "wrong" }, { sellerId: "208800000000000X" }, { keyMode: "certificate" }, { notifyUrl: "http://merchant.example.test/notify" }, { notifyUrl: "https://merchant.example.test/notify?secret=1" }, { notifyUrl: "https://a:b@merchant.example.test/notify" }, { appPrivateKeyPem: "invalid" }])("rejects invalid or unsupported signing configuration %j", override => {
  expect(() => createAlipayAppOrderSigner({ ...alipayOptions(), ...override } as ReturnType<typeof alipayOptions>)).toThrow();
});
it("does not accept non-RSA or short signing and verification keys", () => {
  for (const pair of [generateKeyPairSync("rsa", { modulusLength: 1024 }), generateKeyPairSync("ec", { namedCurve: "prime256v1" })]) {
    expect(() => createAlipayAppOrderSigner({ ...alipayOptions(), appPrivateKeyPem: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString() })).toThrow();
    expect(() => createAlipayAppResultVerifier({ ...alipayVerifierOptions(), alipayPublicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }).toString() })).toThrow();
  }
});
it("authenticates exact response bytes but emits only a hint requiring server query", () => {
  const body = JSON.stringify(alipayResultBody({ extra: { note: '嵌套 "sign": {}, 反斜线\\', value: [1, true, null] } }), null, 2), raw = alipayResult(body);
  const result = createAlipayAppResultVerifier(alipayVerifierOptions()).verifyResult(raw, alipayInput());
  expect(result).toMatchObject({ authority: "client_return_hint", requiresServerQuery: true, amountMinor: 1234 });
  for (const field of ["status", "verificationMethod", "signatureVerified", "extra", "orderString"]) expect(result).not.toHaveProperty(field);
  expect(Object.isFrozen(result)).toBe(true); expect(result.signedBodySha256).toBe(createHash("sha256").update(body).digest("hex"));
});
it.each([{ app_id: "2021000000000002" }, { seller_id: "2088000000000002" }, { out_trade_no: "another" }, { total_amount: "12.35" }, { total_amount: 12.34 }, { total_amount: "012.34" }, { code: "40004" }, { trade_no: "not-a-trade" }, { auth_app_id: "2021000000000002" }, { charset: "GBK" }])("rejects authenticated but mismatched business fields %j", override => {
  expect(() => createAlipayAppResultVerifier(alipayVerifierOptions()).verifyResult(alipayResult(JSON.stringify(alipayResultBody(override))), alipayInput())).toThrow();
});
it("accepts UTF-8 casing and a matching self-owned auth application", () => {
  expect(createAlipayAppResultVerifier(alipayVerifierOptions()).verifyResult(alipayResult(JSON.stringify(alipayResultBody({ charset: "UTF-8", auth_app_id: alipayOptions().appId }))), alipayInput()).requiresServerQuery).toBe(true);
});
it.each(["8000", "6001", "4000", "6002", 9000])("does not promote unsigned resultStatus %j", resultStatus => {
  expect(() => createAlipayAppResultVerifier(alipayVerifierOptions()).verifyResult({ ...alipayResult(), resultStatus: resultStatus as string }, alipayInput())).toThrow();
});
it("rejects tampering, reserialization, alternative padding and wrong platform key", () => {
  const verifier = createAlipayAppResultVerifier(alipayVerifierOptions()), raw = alipayResult(JSON.stringify(alipayResultBody(), null, 2));
  for (const result of [raw.result.replace('"12.34"', '"12.35"'), JSON.stringify(JSON.parse(raw.result)), raw.result.replace('"RSA2"', '"RSA"')]) expect(() => verifier.verifyResult({ resultStatus: "9000", result }, alipayInput())).toThrow();
  expect(() => verifier.verifyResult(alipayResult(undefined, constants.RSA_PKCS1_PSS_PADDING), alipayInput())).toThrow();
  expect(() => createAlipayAppResultVerifier({ ...alipayVerifierOptions(), alipayPublicKeyPem: alipayAppKeys.publicKey.export({ type: "spki", format: "pem" }).toString() }).verifyResult(alipayResult(), alipayInput())).toThrow();
});
it("supports reordered envelope keys without confusing nested sign text", () => {
  const raw = alipayResult(), value = JSON.parse(raw.result);
  expect(createAlipayAppResultVerifier(alipayVerifierOptions()).verifyResult({ resultStatus: "9000", result: `{"sign_type":"RSA2","sign":${JSON.stringify(value.sign)},"alipay_trade_app_pay_response":${JSON.stringify(value.alipay_trade_app_pay_response)}}` }, alipayInput()).requiresServerQuery).toBe(true);
});
it.each([
  () => '{"app_id":"bad",'+JSON.stringify(alipayResultBody()).slice(1),
  () => '{"app\\u005fid":"bad",'+JSON.stringify(alipayResultBody()).slice(1),
  () => JSON.stringify(alipayResultBody()).slice(0,-1)+',"extra":{"same":1,"same":2}}',
])("rejects duplicate decoded keys even when signed correctly", body => {
  expect(() => createAlipayAppResultVerifier(alipayVerifierOptions()).verifyResult(alipayResult(body()), alipayInput())).toThrow();
});
it.each(['{"alipay_trade_app_pay_response":{},"alipay_trade_app_pay_response":{}}', '{"alipay_trade_app_pay_response":{},"sign":"a","sign":"b"}', '{"alipay_trade_app_pay_response":{},"alipay_cert_sn":"untrusted"}', '{"alipay_trade_app_pay_response":[]}','{"alipay_trade_app_pay_response":{}}junk', '{"alipay_trade_app_pay_response":{"n":01}}', '{"alipay_trade_app_pay_response":{"n":1e999}}', '{"alipay_trade_app_pay_response":{"n":"\\ud800"}}', '<xml/>']) ("rejects ambiguous or unsupported signed envelopes %s", raw => {
  expect(() => alipaySignedJson(Buffer.from(raw), "alipay_trade_app_pay_response")).toThrow();
});
it("bounds bytes, nesting and nodes and rejects invalid UTF-8", () => {
  for (const raw of [Buffer.from([0xff]), Buffer.alloc(65537,32), Buffer.from('{"alipay_trade_app_pay_response":'+ '['.repeat(18)+'0'+']'.repeat(18)+'}'), Buffer.from(JSON.stringify({ alipay_trade_app_pay_response: { extra: Array(1025).fill(0) } }))]) expect(() => alipaySignedJson(raw, "alipay_trade_app_pay_response")).toThrow();
});
it("retains immutable trusted-key configuration and does not claim replay freshness", () => {
  const options = alipayVerifierOptions(), verifier = createAlipayAppResultVerifier(options), raw = alipayResult(); Object.assign(options, { alipayPublicKeyPem: "invalid", sellerId: "2088000000000002" });
  expect(verifier.verifyResult(raw, alipayInput())).toEqual(verifier.verifyResult(raw, alipayInput()));
  expect(verifier.verifyResult(raw, { ...alipayInput(), expiresAt: "2020-01-01T00:00:00.000Z" }).requiresServerQuery).toBe(true);
});
