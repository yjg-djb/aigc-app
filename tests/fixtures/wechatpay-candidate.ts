import { randomUUID } from "node:crypto";
import { createWechatpayQueryFixture } from "./wechatpay-query.ts";
import { createWechatpayNotificationFixture } from "./wechatpay-notification.ts";
import type { WechatpayPaymentCandidateOptions } from "../../server/orchestration/wechatpay-payment-candidate.ts";

/** In-process signed channel fixture, never a real merchant or network service. */
export function createWechatpayCandidateFixture() {
  const query = createWechatpayQueryFixture(), notification = createWechatpayNotificationFixture();
  const notificationKeyId = "PUB_KEY_ID_3000000002", calls: { url: string; method: string; body: string | null }[] = [];
  let unknownPost = false, tradeState = "SUCCESS";
  const options: WechatpayPaymentCandidateOptions = {
    ...query.options, apiV3Key: notification.options.apiV3Key, now: Date.now,
    trustedKeys: [...query.options.trustedKeys, ...notification.options.trustedKeys.map(key => ({ ...key, keyId: notificationKeyId }))],
    notifyUrl: "https://merchant.example.test/payments/wechatpay", timeoutMs: 5000, describeOrder: () => "Synthetic physical order",
    async fetcher(url, init) {
      calls.push({ url, method: init.method!, body: typeof init.body === "string" ? init.body : null });
      if (init.method === "POST" && unknownPost) throw new Error("Synthetic provider response lost");
      const outTradeNo = new URL(url).pathname.split("/").at(-1)!;
      const response = query.response(init.method === "POST" ? { prepay_id: "synthetic-candidate-prepay" } : query.transaction(outTradeNo, tradeState));
      const result = new Response(new Uint8Array(response.rawBody), { status: response.statusCode, headers: response.headers });
      Object.defineProperty(result, "url", { value: url }); return result;
    },
  };
  return { options, calls, query,
    losePost: () => { unknownPost = true; }, setTradeState: (value: string) => { tradeState = value; },
    notification(outTradeNo: string) {
      const input = notification.request({ outTradeNo, eventId: randomUUID() });
      return { ...input, headers: { ...input.headers, "wechatpay-serial": notificationKeyId } };
    },
  };
}
