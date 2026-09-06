import { createDecipheriv, createSecretKey, type KeyObject } from "node:crypto";

import { paymentError, type ProviderWebhookRequest } from "../context/payment.ts";
import { createWechatpayNotificationSignatureVerifier, type WechatpayNotificationSignatureOptions } from "./wechatpay-notification-signature.ts";

export interface WechatpayPaymentNotificationOptions extends WechatpayNotificationSignatureOptions {
  readonly apiV3Key: Buffer;
  readonly merchantId: string;
  readonly appId: string;
}

/** Authenticated channel data. Local order/attempt binding and amount comparison are still required. */
export interface WechatpayPaymentNotification {
  readonly provider: "wechatpay";
  readonly eventId: string;
  readonly createdAt: string;
  readonly merchantId: string;
  readonly appId: string;
  readonly outTradeNo: string;
  readonly transactionId: string;
  readonly tradeType: "APP";
  readonly tradeState: "SUCCESS";
  readonly totalMinor: number;
  readonly payerTotalMinor: number;
  readonly currency: "CNY";
  readonly succeededAt: string;
  readonly payloadHash: string;
  readonly signatureKeyId: string;
}

function invalid(): Error {
  return paymentError("微信支付通知内容无效", 400, "WECHATPAY_PAYMENT_NOTIFICATION_INVALID");
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}

function parseObject(text: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw invalid(); }
  return object(value);
}

function identifier(value: unknown, max: number, pattern = /^[A-Za-z0-9_-]+$/u): string {
  if (typeof value !== "string" || value.length < 1 || value.length > max || !pattern.test(value)) throw invalid();
  return value;
}

function timestamp(value: unknown): string {
  if (typeof value !== "string" || value.length > 64) throw invalid();
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/u.exec(value);
  if (!parts) throw invalid();
  const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
  const hour = Number(parts[4]), minute = Number(parts[5]), second = Number(parts[6]);
  const zoneHour = Number(parts[10] ?? 0), zoneMinute = Number(parts[11] ?? 0);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59
    || second > 59 || zoneHour > 23 || zoneMinute > 59) throw invalid();
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) throw invalid();
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) throw invalid();
  return new Date(milliseconds).toISOString();
}

function amount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}

function decryptResource(resource: Record<string, unknown>, key: KeyObject): Record<string, unknown> {
  if (resource.algorithm !== "AEAD_AES_256_GCM" || resource.original_type !== "transaction") throw invalid();
  const nonce = resource.nonce, aad = resource.associated_data === undefined ? "" : resource.associated_data;
  if (typeof nonce !== "string" || !/^[\x21-\x7e]{12}$/u.test(nonce)
    || typeof aad !== "string" || Buffer.byteLength(aad, "utf8") > 16) throw invalid();
  const encoded = resource.ciphertext;
  if (typeof encoded !== "string" || encoded.length < 24 || encoded.length > 1_048_576
    || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) throw invalid();
  const ciphertext = Buffer.from(encoded, "base64");
  if (ciphertext.length <= 16 || ciphertext.toString("base64") !== encoded) throw invalid();
  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(ciphertext.subarray(-16));
    plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
  } catch {
    throw paymentError("微信支付通知认证解密失败", 401, "WECHATPAY_NOTIFICATION_DECRYPTION_FAILED");
  }
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(plaintext); }
  catch { throw invalid(); }
  finally { plaintext.fill(0); }
  return parseObject(text);
}

/** The public entry always verifies the raw signature before parsing or decrypting. */
export function createWechatpayPaymentNotificationVerifier(options: WechatpayPaymentNotificationOptions) {
  if (!options || !Buffer.isBuffer(options.apiV3Key) || options.apiV3Key.length !== 32
    || typeof options.merchantId !== "string" || !/^[0-9]{1,32}$/u.test(options.merchantId)
    || typeof options.appId !== "string" || !/^[A-Za-z0-9]{1,32}$/u.test(options.appId)) {
    throw paymentError("微信支付通知解密配置无效", 503, "WECHATPAY_NOTIFICATION_CONFIG_INVALID");
  }
  const merchantId = options.merchantId, appId = options.appId, key = createSecretKey(options.apiV3Key);
  const signature = createWechatpayNotificationSignatureVerifier(options);
  return Object.freeze({
    verifyNotification(input: ProviderWebhookRequest): WechatpayPaymentNotification {
      const signed = signature.verifyNotification(input);
      const envelope = parseObject(signed.body);
      if (envelope.event_type !== "TRANSACTION.SUCCESS" || envelope.resource_type !== "encrypt-resource") throw invalid();
      const eventId = identifier(envelope.id, 36), createdAt = timestamp(envelope.create_time);
      const transaction = decryptResource(object(envelope.resource), key);
      if (transaction.mchid !== merchantId || transaction.appid !== appId) {
        throw paymentError("微信支付通知商户或应用不匹配", 401, "WECHATPAY_NOTIFICATION_MERCHANT_MISMATCH");
      }
      if (transaction.trade_type !== "APP" || transaction.trade_state !== "SUCCESS") throw invalid();
      const amounts = object(transaction.amount), totalMinor = amount(amounts.total), payerTotalMinor = amount(amounts.payer_total);
      if (amounts.currency !== "CNY" || amounts.payer_currency !== "CNY" || payerTotalMinor > totalMinor) throw invalid();
      const succeededAt = timestamp(transaction.success_time);
      if (Date.parse(succeededAt) > Date.parse(createdAt) || Date.parse(createdAt) > Date.parse(signed.signedAt) + 300_000) throw invalid();
      return Object.freeze({
        provider: "wechatpay", eventId, createdAt, merchantId, appId,
        outTradeNo: identifier(transaction.out_trade_no, 32, /^[A-Za-z0-9_*-]+$/u),
        transactionId: identifier(transaction.transaction_id, 32), tradeType: "APP", tradeState: "SUCCESS",
        totalMinor, payerTotalMinor, currency: "CNY", succeededAt,
        payloadHash: signed.payloadHash, signatureKeyId: signed.keyId,
      });
    },
  });
}
