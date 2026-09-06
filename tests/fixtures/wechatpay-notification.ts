import { createCipheriv, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { ProviderWebhookRequest } from "../../server/context/payment.ts";
import type { WechatpayPaymentNotificationOptions } from "../../server/integrations/wechatpay-payment-notification.ts";

export function createWechatpayNotificationFixture(merchantId = "1900000001") {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }), key = randomBytes(32), now = Date.now();
  const appId = "wxSyntheticApp1", keyId = "PUB_KEY_ID_3000000001";
  const options: WechatpayPaymentNotificationOptions = {
    merchantId, appId, apiV3Key: key, now: () => now,
    trustedKeys: [{ keyId, publicKeyPem: rsa.publicKey.export({ type: "spki", format: "pem" }).toString() }],
  };
  function request(input: { outTradeNo: string; eventId?: string; transactionId?: string; totalMinor?: number; payerTotalMinor?: number; merchantId?: string }): ProviderWebhookRequest {
    const nonce = "nonce0123456", aad = "transaction", cipher = createCipheriv("aes-256-gcm", key, Buffer.from(nonce));
    cipher.setAAD(Buffer.from(aad));
    const plaintext = Buffer.from(JSON.stringify({ mchid: input.merchantId ?? merchantId, appid: appId,
      out_trade_no: input.outTradeNo, transaction_id: input.transactionId ?? "4200000000000000000000000001", trade_type: "APP", trade_state: "SUCCESS",
      success_time: new Date(now - 1000).toISOString(), amount: { total: input.totalMinor ?? 10_000, payer_total: input.payerTotalMinor ?? input.totalMinor ?? 10_000, currency: "CNY", payer_currency: "CNY" } }));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]).toString("base64");
    const rawBody = Buffer.from(JSON.stringify({ id: input.eventId ?? "EV-synthetic-1", create_time: new Date(now).toISOString(), event_type: "TRANSACTION.SUCCESS", resource_type: "encrypt-resource",
      resource: { algorithm: "AEAD_AES_256_GCM", original_type: "transaction", nonce, associated_data: aad, ciphertext } }));
    const timestamp = String(Math.floor(now / 1000)), signatureNonce = "independent-signature-nonce";
    return { provider: "wechatpay", rawBody, headers: { "wechatpay-timestamp": timestamp, "wechatpay-nonce": signatureNonce, "wechatpay-serial": keyId,
      "wechatpay-signature": sign("RSA-SHA256", Buffer.concat([Buffer.from(`${timestamp}\n${signatureNonce}\n`), rawBody, Buffer.from("\n")]), rsa.privateKey).toString("base64") } };
  }
  return { options, request };
}
