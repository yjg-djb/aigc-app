import { constants, generateKeyPairSync, sign } from "node:crypto";
import type { ProviderIntentRequest } from "../../server/context/payment.ts";
import type { AlipayAppOrderOptions } from "../../server/integrations/alipay-app-order.ts";

export const alipayAppKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const alipayPlatformKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const alipayNow = Date.parse("2026-09-06T15:59:30.123Z");
export const alipayOptions = (): AlipayAppOrderOptions => ({ appId: "2021000000000001", sellerId: "2088000000000001", keyMode: "public_key", notifyUrl: "https://merchant.example.test/alipay-notify", appPrivateKeyPem: alipayAppKeys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), now: () => alipayNow });
export const alipayInput = (): ProviderIntentRequest => ({ localPaymentId: "98400000-0000-4000-8000-000000000001", orderId: "98500000-0000-4000-8000-000000000001", orderNo: "OD-synthetic", provider: "alipay", amountMinor: 1234, currency: "CNY", expiresAt: new Date(alipayNow + 600000).toISOString(), idempotencyKey: "98600000-0000-4000-8000-000000000001" });
export const alipayVerifierOptions = () => ({ ...alipayOptions(), alipayPublicKeyPem: alipayPlatformKeys.publicKey.export({ type: "spki", format: "pem" }).toString() });
export function alipayResultBody(overrides: Readonly<Record<string, unknown>> = {}) {
  return { code: "10000", msg: "Success", app_id: alipayOptions().appId, seller_id: alipayOptions().sellerId, out_trade_no: alipayInput().localPaymentId.replaceAll("-", ""), trade_no: "2026090622001400000000000001", total_amount: "12.34", charset: "utf-8", timestamp: "2026-09-07 00:00:00", ...overrides };
}
export function alipayResult(rawBody = JSON.stringify(alipayResultBody()), padding = constants.RSA_PKCS1_PADDING) {
  const signature = sign("RSA-SHA256", Buffer.from(rawBody), { key: alipayPlatformKeys.privateKey, padding }).toString("base64");
  return { resultStatus: "9000", result: `{"alipay_trade_app_pay_response":${rawBody},"sign":${JSON.stringify(signature)},"sign_type":"RSA2"}` };
}
