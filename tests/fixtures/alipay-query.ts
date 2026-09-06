import { constants, sign, type KeyObject } from "node:crypto";
import type { ProviderPaymentQuery } from "../../server/context/payment.ts";
import { alipayReference } from "../../server/integrations/alipay-app-order.ts";
import type { AlipayQueryResponse } from "../../server/integrations/alipay-order-query.ts";
import { alipayInput, alipayPlatformKeys, alipayVerifierOptions } from "./alipay-app.ts";

export function alipayQueryInput(): ProviderPaymentQuery {
  const input = alipayInput();
  return { provider: "alipay", localPaymentId: input.localPaymentId, orderId: input.orderId, amountMinor: input.amountMinor, currency: "CNY", providerPaymentId: alipayReference(alipayVerifierOptions(), input.localPaymentId).providerPaymentId };
}
export function alipayQueryBody(overrides: Readonly<Record<string, unknown>> = {}) {
  return { code: "10000", msg: "Success", out_trade_no: alipayInput().localPaymentId.replaceAll("-", ""), trade_no: "2026090622001400000000000001", trade_status: "TRADE_SUCCESS", total_amount: "12.34", send_pay_date: "2026-09-06 23:58:00", ...overrides };
}
export function alipayQueryResponse(rawBody = JSON.stringify(alipayQueryBody()), key: KeyObject = alipayPlatformKeys.privateKey, padding = constants.RSA_PKCS1_PADDING): AlipayQueryResponse {
  const signature = sign("RSA-SHA256", Buffer.from(rawBody), { key, padding }).toString("base64");
  return { statusCode: 200, rawBody: Buffer.from(`{"alipay_trade_query_response":${rawBody},"sign":${JSON.stringify(signature)}}`) };
}
