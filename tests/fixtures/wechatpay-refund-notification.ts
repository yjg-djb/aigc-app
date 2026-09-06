import { createCipheriv, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { ProviderWebhookRequest } from "../../server/context/payment.ts";

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
export function createWechatpayRefundNotificationFixture(now = Date.now(), merchantId = "1900000001", keyId = "PUB_KEY_ID_3000000001") {
  const key = randomBytes(32);
  const options = { merchantId, apiV3Key: key, now: () => now, trustedKeys: [{ keyId, publicKeyPem: rsa.publicKey.export({ type: "spki", format: "pem" }).toString() }] };
  function signed(rawBody: Buffer, signedAt = now): ProviderWebhookRequest {
    const timestamp = String(Math.floor(signedAt / 1000)), nonce = "synthetic-refund-signature";
    return { provider: "wechatpay", rawBody, headers: { "wechatpay-timestamp": timestamp, "wechatpay-nonce": nonce, "wechatpay-serial": keyId,
      "wechatpay-signature": sign("RSA-SHA256", Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), rawBody, Buffer.from("\n")]), rsa.privateKey).toString("base64") } };
  }
  function request(value: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}, resource: Record<string, unknown> = {}): ProviderWebhookRequest {
    const status = value.refund_status ?? "SUCCESS", nonce = randomBytes(6).toString("hex"), aad = "refund";
    const body = { mchid: merchantId, transaction_id: "4200000000000000000000000001", out_trade_no: "12345678123442348234123456789abc",
      out_refund_no: "22345678123442348234123456789abc", refund_id: "500000000000000000000001", refund_status: status,
      ...(status === "SUCCESS" ? { success_time: new Date(now - 1000).toISOString() } : {}), user_received_account: "Synthetic private destination",
      amount: { total: 10000, refund: 5000, payer_total: 8000, payer_refund: 4000 }, ...value };
    const cipher = createCipheriv("aes-256-gcm", key, Buffer.from(nonce)); cipher.setAAD(Buffer.from(aad));
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(body))), cipher.final(), cipher.getAuthTag()]).toString("base64");
    return signed(Buffer.from(JSON.stringify({ id: "EV-refund-synthetic-1", create_time: new Date(now).toISOString(), event_type: `REFUND.${status}`, resource_type: "encrypt-resource",
      resource: { algorithm: "AEAD_AES_256_GCM", original_type: "refund", nonce, associated_data: aad, ciphertext, ...resource }, ...envelope })));
  }
  return { options, request, signed, now };
}
