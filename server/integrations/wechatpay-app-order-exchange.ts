import { paymentError, type ProviderIntentRequest, type ProviderWebhookRequest } from "../context/payment.ts";
import { createWechatpayAppOrderSigner, type WechatpayAppOrderOptions, type WechatpaySignedAppOrder } from "./wechatpay-app-order.ts";
import { createWechatpayNotificationSignatureVerifier, type WechatpayTrustedPublicKey } from "./wechatpay-notification-signature.ts";
import type { WechatpayPaymentReference } from "./wechatpay-payment-fact.ts";

export interface WechatpayAppOrderResponse {
  readonly statusCode: number;
  readonly rawBody: Buffer;
  readonly headers: ProviderWebhookRequest["headers"];
}

export interface WechatpayAppOrderExchangeOptions extends WechatpayAppOrderOptions {
  readonly trustedKeys: readonly WechatpayTrustedPublicKey[];
  /** Trusted transport must return this exact request's direct response, with no redirects or POST retries.
   * Production transport must own TLS, fixed origin, bounded timeout/body size and cancellation. */
  readonly transport: (command: WechatpaySignedAppOrder) => Promise<WechatpayAppOrderResponse>;
}

/** Server-side prepay evidence, not a payment fact or an SDK-ready ProviderIntentResult.
 * Request association relies on trusted transport: the signed body does not echo the order. */
export interface WechatpayAppOrderReceipt {
  readonly provider: "wechatpay";
  readonly reference: WechatpayPaymentReference;
  readonly request: ProviderIntentRequest;
  readonly requestBodySha256: string;
  readonly prepayId: string;
  readonly expiresAt: string;
  readonly responseBodySha256: string;
  readonly signatureKeyId: string;
  readonly signedAt: string;
  readonly receivedAt: string;
  readonly association: "direct_transport_response";
}

function unknownOutcome(): Error {
  // retryable keeps the existing service from terminally failing an uncertain attempt.
  // It is NOT permission to retry this POST; recovery must query the original reference.
  return paymentError("微信下单结果未知，需按原支付引用核查", 502, "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", true);
}

/** Candidate only: no built-in network transport, persistence, gateway registration or automatic retry. */
export function createWechatpayAppOrderExchange(options: WechatpayAppOrderExchangeOptions) {
  if (!options || typeof options.transport !== "function") {
    throw paymentError("微信下单传输配置无效", 503, "WECHATPAY_APP_ORDER_TRANSPORT_INVALID");
  }
  const transport = options.transport, now = options.now ?? Date.now;
  const signer = createWechatpayAppOrderSigner(options);
  // API responses and notifications use the same timestamp/nonce/raw-body signature message.
  // Notification-specific errors are contained here and never escape as terminal POST failures.
  const verifier = createWechatpayNotificationSignatureVerifier({ trustedKeys: options.trustedKeys, now });
  return Object.freeze({
    prepareExchange(input: ProviderIntentRequest, description: string) {
      const command = signer.prepareIntent(input, description);
      let execution: Promise<WechatpayAppOrderReceipt> | undefined;
      async function dispatch(): Promise<WechatpayAppOrderReceipt> {
        const dispatchedAt = now(), preparedAt = Date.parse(command.signedAt);
        // Local policy: maximum 30-second queue and 5-second margin over the provider's minute.
        if (!Number.isSafeInteger(dispatchedAt) || dispatchedAt < preparedAt || dispatchedAt - preparedAt > 30_000
          || Date.parse(command.request.expiresAt!) - dispatchedAt < 65_000) {
          throw paymentError("微信下单命令发送窗口已失效，尚未发送", 409, "WECHATPAY_APP_ORDER_NOT_SENT");
        }
        try {
          const response = await transport(command);
          if (!response || response.statusCode !== 200) throw unknownOutcome();
          const evidence = verifier.verifyNotification({ provider: "wechatpay", rawBody: response.rawBody, headers: response.headers });
          const body: unknown = JSON.parse(evidence.body);
          if (!body || typeof body !== "object" || Array.isArray(body) || !("prepay_id" in body)
            || typeof body.prepay_id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(body.prepay_id)) throw unknownOutcome();
          // Start the two-hour cap before dispatch; never extend the authoritative local deadline.
          const expiresAt = Math.min(Date.parse(command.request.expiresAt!), dispatchedAt + 2 * 60 * 60 * 1000);
          const receivedAt = Date.parse(evidence.receivedAt);
          if (receivedAt < dispatchedAt || receivedAt >= expiresAt) throw unknownOutcome();
          return Object.freeze({ provider: "wechatpay", reference: command.reference, request: command.request,
            requestBodySha256: command.bodySha256, prepayId: body.prepay_id, expiresAt: new Date(expiresAt).toISOString(),
            responseBodySha256: evidence.payloadHash, signatureKeyId: evidence.keyId,
            signedAt: evidence.signedAt, receivedAt: evidence.receivedAt, association: "direct_transport_response" });
        } catch {
          // No raw provider error, headers, signature or body is included in exposed errors.
          throw unknownOutcome();
        }
      }
      return Object.freeze({
        command,
        execute(): Promise<WechatpayAppOrderReceipt> {
          // Assign before invoking injected code, including reentrant or concurrent callers.
          // Success AND failure are memoized for this handle only, not across restarts/handles.
          execution ??= Promise.resolve().then(dispatch);
          return execution;
        },
      });
    },
  });
}
