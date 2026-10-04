import { constants, createHash, createPublicKey, sign } from "node:crypto";
import { alipayPlatformKeys, alipayVerifierOptions } from "./alipay-app.ts";

/** Synthetic keys and direct exchange only; never contacts a provider. */
export function alipayRefundCommandFixture(refundId: string, outTradeNo: string) {
  const calls: string[] = []; let lost = false, observedAt = Date.now();
  const options = { ...alipayVerifierOptions(), now: () => observedAt, timeoutMs: 5000,
    async fetcher(url: string, init: RequestInit) {
      const method = new URLSearchParams(String(init.body)).get("method")!; calls.push(method);
      const query = method === "alipay.trade.fastpay.refund.query";
      if (lost && !query) throw new Error("Synthetic response lost");
      const raw = JSON.stringify({ code: "10000", trade_no: "2026090622001400000000000001", out_trade_no: outTradeNo,
        ...(query ? { out_request_no: refundId.replaceAll("-", ""), total_amount: "100.00", refund_amount: "50.00", refund_status: "REFUND_SUCCESS" }
          : { refund_fee: "50.00", fund_change: "Y" }) });
      const signature = sign("RSA-SHA256", Buffer.from(raw), { key: alipayPlatformKeys.privateKey, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
      const response = new Response(`{"${query ? "alipay_trade_fastpay_refund_query_response" : "alipay_trade_refund_response"}":${raw},"sign":${JSON.stringify(signature)}}`, { headers: { "content-type": "application/json" } });
      Object.defineProperty(response, "url", { value: url }); return response;
    } };
  const hash = (pem: string) => createHash("sha256").update(createPublicKey(pem).export({ type: "spki", format: "der" })).digest("hex");
  if (!options.appPrivateKeyPem) throw new Error("Synthetic refund fixture requires a local signing key");
  const policy = { appId: options.appId, sellerId: options.sellerId, keyMode: options.keyMode, reason: "Synthetic refund",
    signatureKeySha256: hash(options.alipayPublicKeyPem), signingKeySha256: hash(options.appPrivateKeyPem) };
  return { options, policy, calls, lose: () => { lost = true; }, advance: () => { observedAt += 1000; } };
}
