import { constants, createHash, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ProviderIntentRequest } from "../../server/context/payment.ts";
import { createWechatpayAppOrderSigner, type WechatpayAppOrderOptions } from "../../server/integrations/wechatpay-app-order.ts";

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 }), now = Date.parse("2026-09-06T06:00:00.123Z");
const options = (): WechatpayAppOrderOptions => ({ merchantId: "1900000001", appId: "wxSyntheticApp1", notifyUrl: "https://merchant.example.test/wechat-notify",
  merchantCertificateSerial: "ABCD0123", merchantPrivateKeyPem: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), now: () => now, nonce: () => "0123456789abcdef0123456789abcdef" });
const input = (): ProviderIntentRequest => ({ localPaymentId: "98400000-0000-4000-8000-000000000001", orderId: "98500000-0000-4000-8000-000000000001",
  orderNo: "OD-synthetic-1", provider: "wechatpay", amountMinor: 10_000, currency: "CNY", expiresAt: new Date(now + 600_000).toISOString(), idempotencyKey: "98600000-0000-4000-8000-000000000001" });
const invalid = { code: "WECHATPAY_APP_ORDER_INPUT_INVALID" };
function parts(header: string) { return Object.fromEntries([...header.matchAll(/([a-z_]+)="([^"]+)"/gu)].map(match => [match[1]!, match[2]!])); }

describe("offline WeChat APP order signing", () => {
  it("signs the exact merchant order bytes with the merchant certificate and RSA PKCS1 v1.5", () => {
    const result = createWechatpayAppOrderSigner(options()).prepareIntent(input(), '合成测试商品 "定制款"');
    const auth = parts(result.headers.Authorization);
    expect(auth).toMatchObject({ mchid: "1900000001", serial_no: "ABCD0123", timestamp: String(Math.floor(now / 1000)), nonce_str: "0123456789abcdef0123456789abcdef" });
    expect(verify("RSA-SHA256", Buffer.from(`POST\n/v3/pay/transactions/app\n${auth.timestamp}\n${auth.nonce_str}\n${result.body}\n`), { key: keys.publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(auth.signature!, "base64"))).toBe(true);
    expect(JSON.parse(result.body)).toEqual({ appid: "wxSyntheticApp1", mchid: "1900000001", description: '合成测试商品 "定制款"',
      out_trade_no: "98400000000040008000000000000001", time_expire: input().expiresAt, notify_url: options().notifyUrl, amount: { total: 10_000, currency: "CNY" } });
    expect(result.bodySha256).toBe(createHash("sha256").update(result.body).digest("hex"));
    expect(result.reference.providerPaymentId).toBe("1900000001:98400000000040008000000000000001");
    expect(result.request).toEqual(input());
    for (const value of [result, result.request, result.reference, result.headers]) expect(Object.isFrozen(value)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("PRIVATE KEY");
    expect(result).not.toHaveProperty("prepayId"); expect(result).not.toHaveProperty("status");
  });
  it("detects body, method, path and final-newline tampering with an independent verifier", () => {
    const result = createWechatpayAppOrderSigner(options()).prepareIntent(input(), "测试商品"), auth = parts(result.headers.Authorization);
    for (const message of [
      `POST\n${result.path}\n${auth.timestamp}\n${auth.nonce_str}\n${result.body} \n`,
      `GET\n${result.path}\n${auth.timestamp}\n${auth.nonce_str}\n${result.body}\n`,
      `POST\n/v3/pay/transactions/jsapi\n${auth.timestamp}\n${auth.nonce_str}\n${result.body}\n`,
      `POST\n${result.path}\n${auth.timestamp}\n${auth.nonce_str}\n${result.body}`,
    ]) expect(verify("RSA-SHA256", Buffer.from(message), keys.publicKey, Buffer.from(auth.signature!, "base64"))).toBe(false);
  });
  it("retains the same original body/reference when signing again with fresh authorization", () => {
    let sequence = 0;
    const signer = createWechatpayAppOrderSigner({ ...options(), nonce: () => `nonce${String(++sequence).padStart(16, "0")}` });
    const first = signer.prepareIntent(input(), "测试商品"), second = signer.prepareIntent(input(), "测试商品");
    expect(first.body).toBe(second.body); expect(first.reference).toEqual(second.reference);
    expect(first.headers.Authorization).not.toBe(second.headers.Authorization);
  });
  it("uses secure random nonces by default", () => {
    const config = { ...options(), nonce: undefined }, signer = createWechatpayAppOrderSigner(config);
    const first = parts(signer.prepareIntent(input(), "测试商品").headers.Authorization).nonce_str;
    const second = parts(signer.prepareIntent(input(), "测试商品").headers.Authorization).nonce_str;
    expect(first).toMatch(/^[0-9a-f]{32}$/u); expect(second).toMatch(/^[0-9a-f]{32}$/u); expect(first).not.toBe(second);
  });
  it.each([0, -1, 1.5, "100", null, true, Infinity, NaN, 2_147_483_648])("rejects unsupported order amount %j", amountMinor => {
    expect(() => createWechatpayAppOrderSigner(options()).prepareIntent({ ...input(), amountMinor: amountMinor as number }, "测试商品")).toThrowError(expect.objectContaining(invalid));
  });
  it.each([1, 2_147_483_647])("accepts the integer order amount boundary %i", amountMinor => {
    expect(JSON.parse(createWechatpayAppOrderSigner(options()).prepareIntent({ ...input(), amountMinor }, "测试商品").body).amount.total).toBe(amountMinor);
  });
  it.each([["currency", "USD"], ["currency", "cny"], ["provider", "alipay"], ["orderId", "invalid"], ["idempotencyKey", "invalid"], ["orderNo", ""], ["orderNo", 123]])("rejects invalid command field %s", (field, value) => {
    expect(() => createWechatpayAppOrderSigner(options()).prepareIntent({ ...input(), [field as string]: value }, "测试商品")).toThrowError(expect.objectContaining(invalid));
  });
  it.each([null, "2026-09-06", "2026-02-30T00:00:00.000Z", "2026-09-06T14:10:00+08:00"])("requires a canonical authoritative UTC deadline %j", expiresAt => {
    expect(() => createWechatpayAppOrderSigner(options()).prepareIntent({ ...input(), expiresAt }, "测试商品")).toThrowError(expect.objectContaining(invalid));
  });
  it.each([59_999, 0, -1000, 15 * 86_400_000 + 1])("does not silently extend or clip a provider deadline %i ms away", delta => {
    expect(() => createWechatpayAppOrderSigner(options()).prepareIntent({ ...input(), expiresAt: new Date(now + delta).toISOString() }, "测试商品")).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ORDER_EXPIRY_INVALID" }));
  });
  it.each([60_000, 15 * 86_400_000])("preserves the accepted deadline boundary %i ms", delta => {
    const expiresAt = new Date(now + delta).toISOString();
    expect(JSON.parse(createWechatpayAppOrderSigner(options()).prepareIntent({ ...input(), expiresAt }, "测试商品").body).time_expire).toBe(expiresAt);
  });
  it.each(["", " padded ", "x".repeat(128), "line\nbreak", "\ud800"])("rejects an invalid explicit product description %j", description => {
    expect(() => createWechatpayAppOrderSigner(options()).prepareIntent(input(), description)).toThrowError(expect.objectContaining(invalid));
  });
  it("captures caller input before clock and nonce callbacks can mutate it", () => {
    const original = { ...input() }, config = { ...options(), now: () => { original.amountMinor = 1; return now; }, nonce: () => { original.localPaymentId = "invalid"; return "0123456789abcdef"; } };
    const result = createWechatpayAppOrderSigner(config).prepareIntent(original, "测试商品");
    expect(result.request).toEqual(input()); expect(JSON.parse(result.body).amount.total).toBe(10_000);
  });
  it("captures merchant configuration and key at construction", () => {
    const config = { ...options() }, signer = createWechatpayAppOrderSigner(config);
    config.merchantPrivateKeyPem = "invalid"; config.merchantId = "1"; config.appId = "other"; config.notifyUrl = "http://other.test"; config.now = () => 0;
    expect(JSON.parse(signer.prepareIntent(input(), "测试商品").body)).toMatchObject({ mchid: "1900000001", appid: "wxSyntheticApp1", notify_url: options().notifyUrl });
  });
  it.each(["http://example.test/notify", "https://user:password@example.test/notify", "https://example.test/notify?key=1", "https://example.test/notify#fragment", " https://example.test/notify", "not-a-url"])("rejects unsafe or ambiguous callback configuration %s", notifyUrl => {
    expect(() => createWechatpayAppOrderSigner({ ...options(), notifyUrl })).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ORDER_CONFIG_INVALID" }));
  });
  it.each(["PUB_KEY_ID_3000000001", 'ABCD",mchid="other', "abcd"])("rejects platform key ids or header injection as merchant certificate serial %s", merchantCertificateSerial => {
    expect(() => createWechatpayAppOrderSigner({ ...options(), merchantCertificateSerial })).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ORDER_CONFIG_INVALID" }));
  });
  it("rejects malformed, public, EC and weak RSA key material without disclosing it", () => {
    const weak = generateKeyPairSync("rsa", { modulusLength: 1024 }), ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    for (const merchantPrivateKeyPem of ["invalid", keys.publicKey.export({ type: "spki", format: "pem" }).toString(), weak.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), ec.privateKey.export({ type: "pkcs8", format: "pem" }).toString()]) {
      expect(() => createWechatpayAppOrderSigner({ ...options(), merchantPrivateKeyPem })).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ORDER_CONFIG_INVALID", message: "微信APP下单签名配置无效" }));
    }
  });
  it.each([NaN, Infinity, -1, 1.5])("rejects invalid signing clock %s", timestamp => {
    expect(() => createWechatpayAppOrderSigner({ ...options(), now: () => timestamp }).prepareIntent(input(), "测试商品")).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ORDER_CLOCK_INVALID" }));
  });
  it.each(["short", "x".repeat(33), "0123456789abcde\n", '0123456789abcde"'])("rejects invalid signing nonce %j", nonce => {
    expect(() => createWechatpayAppOrderSigner({ ...options(), nonce: () => nonce }).prepareIntent(input(), "测试商品")).toThrowError(expect.objectContaining({ code: "WECHATPAY_APP_ORDER_NONCE_INVALID" }));
  });
  it("preserves clock/nonce failures without retries", () => {
    const failure = new Error("synthetic dependency failure");
    for (const config of [{ ...options(), now: () => { throw failure; } }, { ...options(), nonce: () => { throw failure; } }]) {
      expect(() => createWechatpayAppOrderSigner(config).prepareIntent(input(), "测试商品")).toThrow(failure);
    }
  });
});
