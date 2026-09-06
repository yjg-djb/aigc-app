import { randomUUID } from "node:crypto";
import type { AlipayPaymentCandidateOptions } from "../../server/orchestration/alipay-payment-candidate.ts";
import { alipayVerifierOptions } from "./alipay-app.ts";
import { alipayQueryBody, alipayQueryResponse } from "./alipay-query.ts";
import { alipayNotification, alipayNotificationFields } from "./alipay-notification.ts";

/** Synthetic signed channel responses only; no real network or merchant configuration. */
export function createAlipayCandidateFixture() {
  const calls: { url: string; method: string; body: string }[] = [];
  let state = "TRADE_SUCCESS", amount = "100.00", responseOrder: string | null = null;
  const china = (at: number) => new Date(at + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
  const options: AlipayPaymentCandidateOptions = { ...alipayVerifierOptions(), now: Date.now, timeoutMs: 5000,
    notifyUrl: "https://candidate.example.test/api/payments/provider-events/alipay", describeOrder: () => "Synthetic physical order",
    async fetcher(url, init) {
      calls.push({ url, method: init.method!, body: String(init.body) });
      if (state === "NETWORK_ERROR") throw new Error("synthetic private network diagnostic");
      const fields = new URLSearchParams(String(init.body));
      if (url !== "https://openapi.alipay.com/gateway.do" || init.method !== "POST" || fields.get("method") !== "alipay.trade.query") throw new Error("Unexpected synthetic channel command");
      const outTradeNo = JSON.parse(fields.get("biz_content")!).out_trade_no;
      const signed = alipayQueryResponse(JSON.stringify(alipayQueryBody({ out_trade_no: responseOrder ?? outTradeNo, total_amount: amount, trade_status: state, send_pay_date: state === "WAIT_BUYER_PAY" ? undefined : china(Date.now() - 60000) })));
      const response = new Response(new Uint8Array(signed.rawBody), { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }); Object.defineProperty(response, "url", { value: url }); return response;
    },
  };
  return { options, calls, setState: (value: string) => { state = value; }, setAmount: (value: string) => { amount = value; }, setResponseOrder: (value: string) => { responseOrder = value; },
    notification(outTradeNo: string) { return alipayNotification(alipayNotificationFields({ out_trade_no: outTradeNo, total_amount: amount, notify_id: randomUUID(), gmt_create: china(Date.now() - 120000), gmt_payment: china(Date.now() - 60000), notify_time: china(Date.now()) })); },
  };
}
