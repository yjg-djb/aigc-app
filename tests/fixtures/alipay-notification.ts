import { constants, sign, type KeyObject } from "node:crypto";
import type { ProviderWebhookRequest } from "../../server/context/payment.ts";
import { alipayInput, alipayPlatformKeys, alipayVerifierOptions } from "./alipay-app.ts";

export function alipayNotificationFields(overrides: Readonly<Record<string, string>> = {}): Record<string, string> {
  const options = alipayVerifierOptions();
  return { app_id: options.appId, seller_id: options.sellerId, charset: "utf-8", sign_type: "RSA2", notify_type: "trade_status_sync", notify_id: "synthetic-notification-1",
    out_trade_no: alipayInput().localPaymentId.replaceAll("-", ""), trade_no: "2026090622001400000000000001", trade_status: "TRADE_SUCCESS", total_amount: "12.34",
    gmt_create: "2026-09-06 23:57:00", gmt_payment: "2026-09-06 23:58:00", notify_time: "2026-09-06 23:59:00", subject: "合成订单 + 50% & 礼物", ...overrides };
}
export function alipayNotification(fields = alipayNotificationFields(), key: KeyObject = alipayPlatformKeys.privateKey, padding = constants.RSA_PKCS1_PADDING): ProviderWebhookRequest {
  const names = Object.keys(fields).filter(name => name !== "sign" && name !== "sign_type").sort();
  const canonical = names.map(name => `${name}=${fields[name]}`).join("&");
  const signature = sign("RSA-SHA256", Buffer.from(canonical), { key, padding }).toString("base64");
  return { provider: "alipay", headers: { "content-type": "application/x-www-form-urlencoded; charset=UTF-8" }, rawBody: Buffer.from(new URLSearchParams({ ...fields, sign: signature }).toString()) };
}
