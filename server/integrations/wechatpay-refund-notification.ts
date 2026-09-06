import { createDecipheriv, createSecretKey } from "node:crypto";
import type { ProviderWebhookRequest } from "../context/payment.ts";
import { parseWechatpayPaymentReference } from "./wechatpay-payment-fact.ts";
import { createWechatpayNotificationSignatureVerifier, type WechatpayNotificationSignatureOptions } from "./wechatpay-notification-signature.ts";

export interface WechatpayRefundNotificationOptions extends WechatpayNotificationSignatureOptions {
  readonly merchantId: string;
  readonly apiV3Key: Buffer;
}
/** No channel field is supplied by this notification contract. Query before original-channel settlement. */
export interface WechatpayRefundNotification {
  readonly eventId: string;
  readonly merchantId: string;
  readonly localRefundId: string;
  readonly providerPaymentId: string;
  readonly providerRefundId: string;
  readonly transactionId: string;
  readonly status: "SUCCESS" | "CLOSED" | "ABNORMAL";
  readonly totalMinor: number;
  readonly refundMinor: number;
  readonly payerTotalMinor: number;
  readonly payerRefundMinor: number;
  readonly createdAt: string;
  readonly succeededAt: string | null;
  readonly signedAt: string;
  readonly payloadHash: string;
  readonly signatureKeyId: string;
}
const invalid = () => Object.assign(new Error("微信退款通知内容无效"), { code: "WECHATPAY_REFUND_NOTIFICATION_INVALID", statusCode: 400, expose: true });
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
function parse(value: string) { try { return object(JSON.parse(value)); } catch { throw invalid(); } }
function identifier(value: unknown, max = 32): string {
  if (typeof value !== "string" || !new RegExp(`^[A-Za-z0-9_-]{1,${max}}$`, "u").test(value)) throw invalid();
  return value;
}
function money(value: unknown, positive = false): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < (positive ? 1 : 0) || value > 2_147_483_647) throw invalid();
  return value;
}
function time(value: unknown): string {
  if (typeof value !== "string" || value.length > 64) throw invalid();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-](\d{2}):(\d{2}))$/u.exec(value);
  if (!m) throw invalid();
  const d = new Date(0); d.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number(m[1]) < 1 || d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])
    || Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6]) > 59 || Number(m[8] ?? 0) > 23 || Number(m[9] ?? 0) > 59 || !Number.isFinite(Date.parse(value))) throw invalid();
  return new Date(value).toISOString();
}
export function createWechatpayRefundNotificationVerifier(options: WechatpayRefundNotificationOptions) {
  if (!options || !Buffer.isBuffer(options.apiV3Key) || options.apiV3Key.length !== 32 || typeof options.merchantId !== "string" || !/^[0-9]{1,32}$/u.test(options.merchantId)) {
    throw Object.assign(new Error("微信退款通知配置无效"), { code: "WECHATPAY_REFUND_NOTIFICATION_CONFIG_INVALID", statusCode: 503, expose: true });
  }
  const merchantId = options.merchantId, key = createSecretKey(options.apiV3Key), verifier = createWechatpayNotificationSignatureVerifier(options);
  return Object.freeze({
    verify(input: ProviderWebhookRequest): WechatpayRefundNotification {
      const signed = verifier.verifyNotification(input), envelope = parse(signed.body), resource = object(envelope.resource);
      if (envelope.resource_type !== "encrypt-resource" || !["REFUND.SUCCESS", "REFUND.CLOSED", "REFUND.ABNORMAL"].includes(String(envelope.event_type))
        || resource.algorithm !== "AEAD_AES_256_GCM" || resource.original_type !== "refund") throw invalid();
      const eventId = identifier(envelope.id, 36), createdAt = time(envelope.create_time);
      const nonce = resource.nonce, aad = resource.associated_data === undefined ? "" : resource.associated_data, encoded = resource.ciphertext;
      if (typeof nonce !== "string" || !/^[\x21-\x7e]{12}$/u.test(nonce) || typeof aad !== "string" || Buffer.byteLength(aad) > 16
        || typeof encoded !== "string" || encoded.length < 24 || encoded.length > 1_048_576 || encoded.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) throw invalid();
      const ciphertext = Buffer.from(encoded, "base64");
      if (ciphertext.length <= 16 || ciphertext.toString("base64") !== encoded) throw invalid();
      let plaintext: Buffer;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce), { authTagLength: 16 });
        decipher.setAAD(Buffer.from(aad)); decipher.setAuthTag(ciphertext.subarray(-16));
        plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
      } catch { throw Object.assign(new Error("微信退款通知认证解密失败"), { code: "WECHATPAY_NOTIFICATION_DECRYPTION_FAILED", statusCode: 401, expose: true }); }
      let value: Record<string, unknown>;
      try { value = parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(plaintext)); }
      catch { throw invalid(); } finally { plaintext.fill(0); }
      if (value.mchid !== merchantId) throw Object.assign(invalid(), { code: "WECHATPAY_NOTIFICATION_MERCHANT_MISMATCH", statusCode: 401 });
      const status = value.refund_status;
      if ((status !== "SUCCESS" && status !== "CLOSED" && status !== "ABNORMAL") || envelope.event_type !== `REFUND.${status}`) throw invalid();
      const payment = parseWechatpayPaymentReference(merchantId, `${merchantId}:${identifier(value.out_trade_no)}`);
      const refund = parseWechatpayPaymentReference(merchantId, `${merchantId}:${identifier(value.out_refund_no)}`);
      const amount = object(value.amount), totalMinor = money(amount.total, true), refundMinor = money(amount.refund, true);
      const payerTotalMinor = money(amount.payer_total), payerRefundMinor = money(amount.payer_refund);
      if (refundMinor > totalMinor || payerTotalMinor > totalMinor || payerRefundMinor > payerTotalMinor || payerRefundMinor > refundMinor
        || (amount.currency !== undefined && amount.currency !== "CNY")) throw invalid();
      const succeededAt = status === "SUCCESS" ? time(value.success_time) : null;
      if (Date.parse(createdAt) > Date.parse(signed.signedAt) + 300_000 || (succeededAt && succeededAt > createdAt) || (status !== "SUCCESS" && value.success_time !== undefined)) throw invalid();
      // Deliberately omit user_received_account, plaintext, ciphertext, API key and arbitrary metadata.
      return Object.freeze({ eventId, merchantId, localRefundId: refund.localPaymentId, providerPaymentId: payment.providerPaymentId,
        providerRefundId: identifier(value.refund_id), transactionId: identifier(value.transaction_id), status,
        totalMinor, refundMinor, payerTotalMinor, payerRefundMinor, createdAt, succeededAt, signedAt: signed.signedAt, payloadHash: signed.payloadHash, signatureKeyId: signed.keyId });
    },
  });
}
