import { paymentError, type ProviderWebhookRequest, type VerifiedPaymentFact } from "../context/payment.ts";
import { createWechatpayPaymentNotificationVerifier, type WechatpayPaymentNotificationOptions } from "./wechatpay-payment-notification.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export interface WechatpayPaymentReference {
  readonly merchantId: string;
  readonly localPaymentId: string;
  readonly outTradeNo: string;
  readonly providerPaymentId: string;
}

function invalidReference(): Error {
  return paymentError("微信支付引用不符合当前关联策略", 400, "WECHATPAY_PAYMENT_REFERENCE_INVALID");
}

/** One merchant order per local payment attempt; never use a prepay_id as the durable reference. */
export function createWechatpayPaymentReference(merchantId: string, localPaymentId: string): WechatpayPaymentReference {
  if (typeof merchantId !== "string" || !/^[0-9]{1,32}$/u.test(merchantId)
    || typeof localPaymentId !== "string" || !UUID.test(localPaymentId)) throw invalidReference();
  const outTradeNo = localPaymentId.replace(/-/gu, "");
  return Object.freeze({ merchantId, localPaymentId, outTradeNo, providerPaymentId: `${merchantId}:${outTradeNo}` });
}

export function parseWechatpayPaymentReference(merchantId: string, providerPaymentId: string): WechatpayPaymentReference {
  if (typeof merchantId !== "string" || !/^[0-9]{1,32}$/u.test(merchantId)
    || typeof providerPaymentId !== "string" || !providerPaymentId.startsWith(`${merchantId}:`)) throw invalidReference();
  const outTradeNo = providerPaymentId.slice(merchantId.length + 1);
  if (!/^[0-9a-f]{32}$/u.test(outTradeNo)) throw invalidReference();
  const localPaymentId = `${outTradeNo.slice(0, 8)}-${outTradeNo.slice(8, 12)}-${outTradeNo.slice(12, 16)}-${outTradeNo.slice(16, 20)}-${outTradeNo.slice(20)}`;
  return createWechatpayPaymentReference(merchantId, localPaymentId);
}

/** Candidate fact mapping only. The repository still decides matching, replay, anomalies and settlement. */
export function createWechatpayPaymentFactVerifier(options: WechatpayPaymentNotificationOptions) {
  const notifications = createWechatpayPaymentNotificationVerifier(options);
  return Object.freeze({
    verifyWebhook(input: ProviderWebhookRequest): VerifiedPaymentFact {
      const notification = notifications.verifyNotification(input);
      const reference = parseWechatpayPaymentReference(notification.merchantId, `${notification.merchantId}:${notification.outTradeNo}`);
      return Object.freeze({
        provider: "wechatpay", providerPaymentId: reference.providerPaymentId,
        providerEventId: `${notification.merchantId}:${notification.eventId}`,
        status: "succeeded", amountMinor: notification.totalMinor, currency: notification.currency,
        occurredAt: notification.succeededAt, payloadHash: notification.payloadHash,
        verificationMethod: "webhook_signature", signatureVerified: true, failureCode: null,
        metadata: Object.freeze({
          reference_policy: "wechatpay-local-payment-v1", merchant_id: reference.merchantId,
          local_payment_id: reference.localPaymentId, out_trade_no: reference.outTradeNo,
          app_id: notification.appId, transaction_id: notification.transactionId,
          notification_id: notification.eventId, notification_created_at: notification.createdAt,
          payer_total_minor: notification.payerTotalMinor, signature_key_id: notification.signatureKeyId,
        }),
      });
    },
  });
}
