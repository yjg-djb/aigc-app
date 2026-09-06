import { constants, createHash, createPublicKey, verify } from "node:crypto";
import { paymentError, type ProviderIntentRequest } from "../context/payment.ts";
import { alipayConfigError, alipayReference, alipayYuan, captureAlipayIntent, captureAlipayMerchant, type AlipayMerchant } from "./alipay-app-order.ts";
import { alipaySignedJson } from "./alipay-signed-json.ts";

export interface AlipayAppResultOptions extends AlipayMerchant { readonly alipayPublicKeyPem: string; }
const unconfirmed = () => paymentError("支付宝客户端结果未确认，需服务端核查原交易", 502, "ALIPAY_APP_RESULT_UNCONFIRMED", true);
/** A verified client-return hint only. Never emits a VerifiedPaymentFact or changes financial state. */
export function createAlipayAppResultVerifier(options: AlipayAppResultOptions) {
  const merchant = captureAlipayMerchant(options);
  if (typeof options.alipayPublicKeyPem !== "string" || options.alipayPublicKeyPem.length > 16384 || !/^-----BEGIN (?:RSA )?PUBLIC KEY-----\r?\n/u.test(options.alipayPublicKeyPem)) throw alipayConfigError();
  const key = (() => { try { return createPublicKey(options.alipayPublicKeyPem); } catch { throw alipayConfigError(); } })();
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048) throw alipayConfigError();
  const signatureKeySha256 = createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex");
  return Object.freeze({ verifyResult(input: { readonly resultStatus: string; readonly result: string }, expected: ProviderIntentRequest) {
    const request = captureAlipayIntent(expected), reference = alipayReference(merchant, request.localPaymentId);
    if (!input || input.resultStatus !== "9000" || typeof input.result !== "string" || input.result.length > 65536 || Buffer.byteLength(input.result, "utf8") > 65536 || Buffer.from(input.result, "utf8").toString("utf8") !== input.result) throw unconfirmed();
    const raw = Buffer.from(input.result, "utf8"), envelope = alipaySignedJson(raw, "alipay_trade_app_pay_response");
    if (envelope.signType !== "RSA2" || typeof envelope.sign !== "string" || !/^[A-Za-z0-9+/]{342}==$/u.test(envelope.sign)) throw unconfirmed();
    const signature = Buffer.from(envelope.sign, "base64");
    if (signature.toString("base64") !== envelope.sign || signature.length !== 256 || !verify("RSA-SHA256", envelope.signedBytes, { key, padding: constants.RSA_PKCS1_PADDING }, signature)) throw unconfirmed();
    const body = envelope.body;
    if (body.code !== "10000" || body.app_id !== merchant.appId || body.seller_id !== merchant.sellerId || body.out_trade_no !== reference.outTradeNo || body.total_amount !== alipayYuan(request.amountMinor) ||
        typeof body.trade_no !== "string" || !/^[0-9]{16,64}$/u.test(body.trade_no) || (body.auth_app_id !== undefined && body.auth_app_id !== merchant.appId) ||
        (body.charset !== undefined && body.charset !== "utf-8" && body.charset !== "UTF-8")) throw unconfirmed();
    return Object.freeze({ provider: "alipay" as const, authority: "client_return_hint" as const, requiresServerQuery: true as const, reference, orderId: request.orderId, amountMinor: request.amountMinor, currency: "CNY" as const,
      providerTradeNo: body.trade_no, payloadSha256: createHash("sha256").update(raw).digest("hex"), signedBodySha256: createHash("sha256").update(envelope.signedBytes).digest("hex"), signatureKeySha256 });
  } });
}
