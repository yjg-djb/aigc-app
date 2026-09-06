import { generateKeyPairSync, sign } from "node:crypto";
import type { WechatpayOrderQueryOptions } from "../../server/integrations/wechatpay-order-query.ts";

const merchant = generateKeyPairSync("rsa", { modulusLength: 2048 }), platform = generateKeyPairSync("rsa", { modulusLength: 2048 });
export function createWechatpayQueryFixture() {
  const now = Date.now(), merchantId = "1900000001", appId = "wxSyntheticApp1", keyId = "PUB_KEY_ID_3000000001";
  const options: Omit<WechatpayOrderQueryOptions, "transport"> = { merchantId, appId, now: () => now,
    merchantCertificateSerial: "ABCD0123", merchantPrivateKeyPem: merchant.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    trustedKeys: [{ keyId, publicKeyPem: platform.publicKey.export({ type: "spki", format: "pem" }).toString() }] };
  function transaction(outTradeNo: string, state = "SUCCESS") {
    return { mchid: merchantId, appid: appId, out_trade_no: outTradeNo, trade_type: "APP", trade_state: state,
      transaction_id: "4200000000000000000000000001", success_time: new Date(now - 1000).toISOString(),
      amount: { total: 10000, currency: "CNY", payer_total: 8000, payer_currency: "CNY" } };
  }
  function response(value: unknown, timestampMs = now) {
    const rawBody = Buffer.from(JSON.stringify(value)), timestamp = String(Math.floor(timestampMs / 1000)), nonce = "syntheticQueryResponse";
    return { statusCode: 200, rawBody, headers: { "Wechatpay-Timestamp": timestamp, "Wechatpay-Nonce": nonce, "Wechatpay-Serial": keyId,
      "Wechatpay-Signature": sign("RSA-SHA256", Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), rawBody, Buffer.from("\n")]), platform.privateKey).toString("base64") } };
  }
  return { options, transaction, response, merchantPublicKey: merchant.publicKey, now };
}
