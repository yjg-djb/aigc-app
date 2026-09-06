import { constants, createPrivateKey, randomBytes, sign, type KeyObject } from "node:crypto";
import { paymentError, type ProviderPaymentQuery, type VerifiedPaymentFact } from "../context/payment.ts";
import { parseWechatpayPaymentReference, type WechatpayPaymentReference } from "./wechatpay-payment-fact.ts";
import { createWechatpayNotificationSignatureVerifier, type WechatpayNotificationSignatureOptions } from "./wechatpay-notification-signature.ts";
import type { WechatpayAppOrderResponse } from "./wechatpay-app-order-exchange.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export interface WechatpaySignedOrderQuery {
  readonly method: "GET";
  readonly path: string;
  readonly body: "";
  readonly headers: Readonly<{ Authorization: string; Accept: "application/json" }>;
  readonly reference: WechatpayPaymentReference;
  readonly request: ProviderPaymentQuery;
  readonly signedAt: string;
}
export interface WechatpayOrderQueryOptions extends WechatpayNotificationSignatureOptions {
  readonly merchantId: string;
  readonly appId: string;
  readonly merchantCertificateSerial: string;
  readonly merchantPrivateKeyPem: string;
  readonly nonce?: () => string;
  /** Trusted direct GET transport must enforce fixed HTTPS origin, timeout and response limits. */
  readonly transport: (command: WechatpaySignedOrderQuery, signal?: AbortSignal) => Promise<WechatpayAppOrderResponse>;
}
function invalid(): Error { return paymentError("微信查单输入或配置无效", 400, "WECHATPAY_ORDER_QUERY_INVALID"); }
function unconfirmed(): Error { return paymentError("微信查单未取得可用权威结果", 502, "WECHATPAY_ORDER_QUERY_UNCONFIRMED", true); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw unconfirmed();
  return value as Record<string, unknown>;
}
function amount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw unconfirmed();
  return value;
}
function successTime(value: unknown, signedAt: string): string {
  if (typeof value !== "string" || value.length > 64) throw unconfirmed();
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/u.exec(value);
  if (!parts) throw unconfirmed();
  const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
  const date = new Date(0); date.setUTCFullYear(year, month - 1, day);
  if (year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
    || Number(parts[4]) > 23 || Number(parts[5]) > 59 || Number(parts[6]) > 59 || Number(parts[9] ?? 0) > 23 || Number(parts[10] ?? 0) > 59) throw unconfirmed();
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || milliseconds > Date.parse(signedAt) + 300_000) throw unconfirmed();
  return new Date(milliseconds).toISOString();
}

/** Candidate original-reference query. Never creates an order, retries, refunds, or changes the repository itself. */
export function createWechatpayOrderQuery(options: WechatpayOrderQueryOptions) {
  if (!options || typeof options.merchantId !== "string" || !/^[0-9]{1,32}$/u.test(options.merchantId)
    || typeof options.appId !== "string" || !/^[A-Za-z0-9]{1,32}$/u.test(options.appId)
    || typeof options.merchantCertificateSerial !== "string" || !/^[A-F0-9]{1,64}$/u.test(options.merchantCertificateSerial)
    || typeof options.transport !== "function" || (options.nonce !== undefined && typeof options.nonce !== "function")
    || typeof options.merchantPrivateKeyPem !== "string" || options.merchantPrivateKeyPem.length > 16_384
    || !/^-----BEGIN (?:RSA )?PRIVATE KEY-----\r?\n/u.test(options.merchantPrivateKeyPem)) throw invalid();
  let key: KeyObject;
  try { key = createPrivateKey(options.merchantPrivateKeyPem); } catch { throw invalid(); }
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048) throw invalid();
  const merchantId = options.merchantId, appId = options.appId, serial = options.merchantCertificateSerial;
  const transport = options.transport, now = options.now ?? Date.now, nextNonce = options.nonce ?? (() => randomBytes(16).toString("hex"));
  const verifier = createWechatpayNotificationSignatureVerifier(options);
  return Object.freeze({
    async queryPayment(input: ProviderPaymentQuery, signal?: AbortSignal): Promise<VerifiedPaymentFact> {
      if (signal?.aborted) throw unconfirmed();
      if (!input) throw invalid();
      const { localPaymentId, orderId, provider, providerPaymentId, amountMinor, currency } = input;
      const reference = parseWechatpayPaymentReference(merchantId, providerPaymentId);
      if (provider !== "wechatpay" || reference.localPaymentId !== localPaymentId || typeof orderId !== "string" || !UUID.test(orderId)
        || !Number.isSafeInteger(amountMinor) || amountMinor < 0 || currency !== "CNY") throw invalid();
      const request = Object.freeze({ localPaymentId, orderId, provider, providerPaymentId, amountMinor, currency });
      const path = `/v3/pay/transactions/out-trade-no/${reference.outTradeNo}?mchid=${merchantId}`;
      const milliseconds = now(), nonce = nextNonce();
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || !Number.isFinite(new Date(milliseconds).getTime())
        || typeof nonce !== "string" || !/^[A-Za-z0-9]{16,32}$/u.test(nonce)) throw invalid();
      const timestamp = String(Math.floor(milliseconds / 1000));
      const signature = sign("RSA-SHA256", Buffer.from(`GET\n${path}\n${timestamp}\n${nonce}\n\n`), { key, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
      const command: WechatpaySignedOrderQuery = Object.freeze({ method: "GET", path, body: "", reference, request, signedAt: new Date(milliseconds).toISOString(),
        headers: Object.freeze({ Accept: "application/json", Authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${merchantId}",nonce_str="${nonce}",timestamp="${timestamp}",serial_no="${serial}",signature="${signature}"` }) });
      try {
        const response = await transport(command, signal);
        if (!response || response.statusCode !== 200) throw unconfirmed();
        const signed = verifier.verifyNotification({ provider: "wechatpay", rawBody: response.rawBody, headers: response.headers });
        const transaction = object(JSON.parse(signed.body));
        if (transaction.mchid !== merchantId || transaction.appid !== appId || transaction.out_trade_no !== reference.outTradeNo
          || transaction.trade_type !== "APP" || Date.parse(signed.receivedAt) < milliseconds) throw unconfirmed();
        const state = transaction.trade_state;
        // REFUND belongs to refund reconciliation; micropay-only or unknown states are not invented APP facts.
        if (state !== "SUCCESS" && state !== "NOTPAY" && state !== "CLOSED") throw unconfirmed();
        const amounts = object(transaction.amount), total = amount(amounts.total);
        if (amounts.currency !== "CNY") throw unconfirmed();
        let occurredAt = signed.signedAt, transactionId: string | null = null, payerTotal: number | null = null;
        if (state === "SUCCESS") {
          if (typeof transaction.transaction_id !== "string" || !/^[A-Za-z0-9_-]{1,32}$/u.test(transaction.transaction_id)) throw unconfirmed();
          transactionId = transaction.transaction_id; occurredAt = successTime(transaction.success_time, signed.signedAt);
          payerTotal = amount(amounts.payer_total);
          if (payerTotal > total || amounts.payer_currency !== "CNY") throw unconfirmed();
        }
        // Preserve the actual authenticated total. The repository records mismatches against its own order amount.
        return Object.freeze({ provider: "wechatpay", providerPaymentId: reference.providerPaymentId,
          providerEventId: `query:${merchantId}:${reference.outTradeNo}:${signed.signedAt}:${signed.payloadHash}`,
          status: state === "SUCCESS" ? "succeeded" : state === "NOTPAY" ? "pending" : "failed",
          amountMinor: total, currency: "CNY", occurredAt, payloadHash: signed.payloadHash,
          verificationMethod: "provider_query", signatureVerified: true, failureCode: state === "CLOSED" ? "WECHATPAY_ORDER_CLOSED" : null,
          metadata: Object.freeze({ reference_policy: "wechatpay-local-payment-v1", merchant_id: merchantId, app_id: appId,
            local_payment_id: localPaymentId, out_trade_no: reference.outTradeNo, trade_state: state,
            transaction_id: transactionId, payer_total_minor: payerTotal, signature_key_id: signed.keyId, queried_at: signed.signedAt }) });
      } catch { throw unconfirmed(); }
    },
  });
}
