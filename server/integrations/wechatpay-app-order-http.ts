import { createHash } from "node:crypto";
import { readWechatpayHttpResponse } from "./wechatpay-http-response.ts";
import { paymentError } from "../context/payment.ts";
import type { WechatpaySignedAppOrder } from "./wechatpay-app-order.ts";
import type { WechatpayAppOrderResponse } from "./wechatpay-app-order-exchange.ts";

const PATH = "/v3/pay/transactions/app";

export interface WechatpayAppOrderHttpOptions {
  /** Explicit trusted server fetch implementation; no environment lookup or automatic activation. */
  readonly fetcher: (url: string, init: RequestInit) => Promise<Response>;
  /** Entire request, including response reading. Local policy: 10–5000 ms. */
  readonly timeoutMs: number;
}

function unknownOutcome(): Error {
  return paymentError("微信下单传输结果未知，需按原支付引用核查", 502, "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", true);
}

/** Fixed-origin candidate transport; returns raw bytes for the exchange's signature verification. */
export function createWechatpayAppOrderHttpTransport(options: WechatpayAppOrderHttpOptions) {
  if (!options || typeof options.fetcher !== "function" || !Number.isInteger(options.timeoutMs)
    || options.timeoutMs < 10 || options.timeoutMs > 5000) {
    throw paymentError("微信下单HTTP配置无效", 503, "WECHATPAY_APP_ORDER_HTTP_CONFIG_INVALID");
  }
  const fetcher = options.fetcher, timeoutMs = options.timeoutMs;
  return async function transport(command: WechatpaySignedAppOrder, signal?: AbortSignal): Promise<WechatpayAppOrderResponse> {
    // Capture and whitelist all bytes before invoking transport code; never forward extra headers or a caller URL.
    const body = command?.body, authorization = command?.headers?.Authorization;
    const signedAt = Date.parse(command?.signedAt), expiresAt = Date.parse(command?.request?.expiresAt ?? "");
    const now = Date.now();
    if (!command || command.method !== "POST" || command.path !== PATH || typeof body !== "string"
      || !body || Buffer.byteLength(body) > 65_536 || Buffer.from(body).toString("utf8") !== body
      || createHash("sha256").update(body).digest("hex") !== command.bodySha256
      || typeof authorization !== "string" || !/^WECHATPAY2-SHA256-RSA2048 [\x20-\x7e]{1,2000}$/u.test(authorization)
      || command.headers.Accept !== "application/json" || command.headers["Content-Type"] !== "application/json"
      || !Number.isSafeInteger(now) || !Number.isFinite(signedAt) || !Number.isFinite(expiresAt) || now < signedAt || now - signedAt > 30_000
      || expiresAt - now < 65_000 || signal?.aborted) {
      throw paymentError("微信下单HTTP命令无效或发送窗口失效，尚未发送", 409, "WECHATPAY_APP_ORDER_NOT_SENT");
    }
    const headers = Object.freeze({ Authorization: authorization, Accept: "application/json", "Content-Type": "application/json" });
    return readWechatpayHttpResponse({ fetcher, timeoutMs }, PATH, { method: "POST", headers, body }, unknownOutcome, signal);
  };
}
