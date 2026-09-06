import { paymentError } from "../context/payment.ts";
import { parseWechatpayPaymentReference } from "./wechatpay-payment-fact.ts";
import { readWechatpayHttpResponse, type WechatpayHttpOptions } from "./wechatpay-http-response.ts";
import { createWechatpayOrderQuery, type WechatpayOrderQueryOptions, type WechatpaySignedOrderQuery } from "./wechatpay-order-query.ts";

function unconfirmed(): Error {
  return paymentError("微信查单未取得可用权威结果", 502, "WECHATPAY_ORDER_QUERY_UNCONFIRMED", true);
}

export function createWechatpayOrderQueryHttpTransport(options: WechatpayHttpOptions) {
  if (!options || typeof options.fetcher !== "function" || !Number.isInteger(options.timeoutMs) || options.timeoutMs < 10 || options.timeoutMs > 5000) {
    throw paymentError("微信查单HTTP配置无效", 503, "WECHATPAY_ORDER_QUERY_HTTP_CONFIG_INVALID");
  }
  const captured = Object.freeze({ fetcher: options.fetcher, timeoutMs: options.timeoutMs });
  return async function transport(command: WechatpaySignedOrderQuery, signal?: AbortSignal) {
    try {
      if (!command || command.method !== "GET" || command.body !== "" || signal?.aborted) throw unconfirmed();
      const reference = parseWechatpayPaymentReference(command.reference?.merchantId, command.request?.providerPaymentId);
      const path = `/v3/pay/transactions/out-trade-no/${reference.outTradeNo}?mchid=${reference.merchantId}`;
      const authorization = command.headers?.Authorization, signedAt = Date.parse(command.signedAt), now = Date.now();
      if (command.path !== path || command.request.provider !== "wechatpay" || command.request.localPaymentId !== reference.localPaymentId
        || command.reference.providerPaymentId !== reference.providerPaymentId || command.reference.outTradeNo !== reference.outTradeNo
        || command.reference.localPaymentId !== reference.localPaymentId || command.headers?.Accept !== "application/json"
        || typeof authorization !== "string" || !/^WECHATPAY2-SHA256-RSA2048 [\x20-\x7e]{1,2000}$/u.test(authorization)
        || !Number.isSafeInteger(now) || !Number.isFinite(signedAt) || now < signedAt || now - signedAt > 30_000) throw unconfirmed();
      const headers = Object.freeze({ Authorization: authorization, Accept: "application/json" });
      // Empty body participates in the signature but is omitted from fetch's GET options.
      return await readWechatpayHttpResponse(captured, path, { method: "GET", headers }, unconfirmed, signal);
    } catch { throw unconfirmed(); }
  };
}

export type WechatpayQueryClientOptions = Omit<WechatpayOrderQueryOptions, "transport"> & WechatpayHttpOptions;

/** Complete candidate query path; explicit dependencies only, never activates the application's payment gateway. */
export function createWechatpayQueryClient(options: WechatpayQueryClientOptions) {
  const transport = createWechatpayOrderQueryHttpTransport(options);
  return createWechatpayOrderQuery({ ...options, transport });
}
