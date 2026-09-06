import { expect, it } from "vitest";
import type { PaymentRepository } from "../../server/context/payment.ts";
import type { Database } from "../../server/core/database.ts";
import type { alipayReference } from "../../server/integrations/alipay-app-order.ts";
import { createAlipayQueryScheduler } from "../../server/orchestration/alipay-query-scheduler.ts";
import { alipayVerifierOptions } from "./alipay-app.ts";
import { alipayQueryBody, alipayQueryResponse } from "./alipay-query.ts";

export function registerAlipayQuerySchedulerContracts(
  context: () => { database: Database; repository: PaymentRepository },
  order: () => Promise<{ orderId: string; fulfillmentId: string }>,
  intent: (orderId: string) => Promise<ReturnType<typeof alipayReference>>,
) {
  const options = { ...alipayVerifierOptions(), now: Date.now, timeoutMs: 5000 };
  async function due(paymentId: string) {
    return (await context().database.query<{ id: string }>("update payment_query_jobs set next_attempt_at=now()-interval '10 days' where payment_id=$1::uuid returning id", [paymentId])).rows[0]!.id;
  }
  function reply(url: string, outTradeNo: string, overrides: Record<string, unknown> = {}) {
    const signed = alipayQueryResponse(JSON.stringify(alipayQueryBody({ out_trade_no: outTradeNo, total_amount: "100.00", send_pay_date: new Date(Date.now() - 60000 + 8 * 3600000).toISOString().slice(0, 19).replace("T", " "), ...overrides })));
    const response = new Response(new Uint8Array(signed.rawBody), { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }); Object.defineProperty(response, "url", { value: url }); return response;
  }
  it("Alipay scheduler persists waiting and sanitized transport failure then resumes success in a new instance", async () => {
    const { database, repository } = context(), target = await order(), reference = await intent(target.orderId), jobId = await due(reference.localPaymentId);
    let state = "WAIT_BUYER_PAY", calls = 0;
    const fetcher = async (url: string, init: RequestInit) => {
      calls++; expect(url).toBe("https://openapi.alipay.com/gateway.do"); expect(init.method).toBe("POST");
      const fields = new URLSearchParams(String(init.body)); expect(fields.get("method")).toBe("alipay.trade.query"); expect(JSON.parse(fields.get("biz_content")!)).toEqual({ out_trade_no: reference.outTradeNo });
      if (state === "NETWORK_ERROR") throw new Error("private-network-diagnostic");
      return reply(url, reference.outTradeNo, { trade_status: state, ...(state === "WAIT_BUYER_PAY" ? { send_pay_date: undefined } : {}) });
    };
    const runner = createAlipayQueryScheduler(repository, { ...options, fetcher });
    expect(await runner.processNext("alipay-scheduler", 60)).toMatchObject({ jobId, status: "retry_wait", outcome: "pending" });
    state = "NETWORK_ERROR"; await due(reference.localPaymentId);
    expect(await runner.processNext("alipay-scheduler", 60)).toMatchObject({ jobId, status: "retry_wait", errorCode: "ALIPAY_ORDER_QUERY_UNCONFIRMED" });
    const error = (await database.query("select last_error_message,attempt_count,next_attempt_at>now() as delayed from payment_query_jobs where id=$1::uuid", [jobId])).rows[0];
    expect(error).toMatchObject({ attempt_count: 2, delayed: true }); expect(error?.last_error_message).not.toContain("private");
    expect((await database.query("select payment_status from orders where id=$1::uuid", [target.orderId])).rows[0]?.payment_status).toBe("unpaid");
    state = "TRADE_SUCCESS"; await due(reference.localPaymentId);
    expect(await createAlipayQueryScheduler(repository, { ...options, fetcher }).processNext("alipay-new-instance", 60)).toMatchObject({ jobId, status: "completed", outcome: "succeeded" });
    expect(calls).toBe(3); expect((await database.query("select status,attempt_count,lease_owner from payment_query_jobs where id=$1::uuid", [jobId])).rows[0]).toEqual({ status: "completed", attempt_count: 3, lease_owner: null });
    expect((await database.query("select status from order_fulfillments where id=$1::uuid", [target.fulfillmentId])).rows[0]?.status).toBe("paid");
  });
  it("Alipay closed query exhausts a bounded job budget without inventing payment failure or refund", async () => {
    const { database, repository } = context(), target = await order(), reference = await intent(target.orderId), jobId = await due(reference.localPaymentId);
    await database.query("update payment_query_jobs set max_attempts=2 where id=$1::uuid", [jobId]);
    let calls = 0;
    const runner = createAlipayQueryScheduler(repository, { ...options, fetcher: async url => { calls++; return reply(url, reference.outTradeNo, { trade_status: "TRADE_CLOSED" }); } });
    expect(await runner.processNext("alipay-closed", 60)).toMatchObject({ jobId, status: "retry_wait", errorCode: "ALIPAY_ORDER_QUERY_REVIEW_REQUIRED" });
    await due(reference.localPaymentId);
    expect(await runner.processNext("alipay-closed", 60)).toMatchObject({ jobId, status: "dead_letter", errorCode: "ALIPAY_ORDER_QUERY_REVIEW_REQUIRED" });
    expect(calls).toBe(2); expect((await database.query("select status from payments where id=$1::uuid", [reference.localPaymentId])).rows[0]?.status).toBe("pending");
    expect((await database.query("select id from payment_provider_events where payment_id=$1::uuid", [reference.localPaymentId])).rows).toHaveLength(0);
  });
  it("Alipay scheduler rejects a different order's signed HTTP response and retains retry evidence", async () => {
    const { database, repository } = context(), target = await order(), reference = await intent(target.orderId), jobId = await due(reference.localPaymentId);
    let calls = 0;
    const runner = createAlipayQueryScheduler(repository, { ...options, fetcher: async url => { calls++; return reply(url, "98400000000040008000000000000002"); } });
    expect(await runner.processNext("alipay-wrong-order", 60)).toMatchObject({ jobId, status: "retry_wait", errorCode: "ALIPAY_ORDER_QUERY_UNCONFIRMED" });
    expect(calls).toBe(1); expect((await database.query("select payment_status from orders where id=$1::uuid", [target.orderId])).rows[0]?.payment_status).toBe("unpaid");
    expect((await database.query("select id from payment_provider_events where payment_id=$1::uuid", [reference.localPaymentId])).rows).toHaveLength(0);
  });
  it("Alipay new scheduler takes over an expired persisted lease using the same payment reference", async () => {
    const { database, repository } = context(), target = await order(), reference = await intent(target.orderId), jobId = await due(reference.localPaymentId);
    const abandoned = await repository.claimQueryJob("alipay-old-worker", 60, ["alipay"]); expect(abandoned?.id).toBe(jobId);
    await database.query("update payment_query_jobs set lease_until=now()-interval '1 second' where id=$1::uuid", [jobId]);
    let calls = 0;
    const result = await createAlipayQueryScheduler(repository, { ...options, fetcher: async (url, init) => { calls++; expect(JSON.parse(new URLSearchParams(String(init.body)).get("biz_content")!).out_trade_no).toBe(reference.outTradeNo); return reply(url, reference.outTradeNo); } }).processNext("alipay-replacement-worker", 60);
    expect(result).toMatchObject({ jobId, status: "completed", outcome: "succeeded" }); expect(calls).toBe(1);
    expect((await database.query("select attempt_count,lease_owner from payment_query_jobs where id=$1::uuid", [jobId])).rows[0]).toEqual({ attempt_count: 2, lease_owner: null });
  });
  it("Alipay scheduler bounds uncooperative HTTP and resumes the original stored job on a later run", async () => {
    const { database, repository } = context(), target = await order(), reference = await intent(target.orderId), jobId = await due(reference.localPaymentId);
    let signal: AbortSignal | null | undefined;
    const runner = createAlipayQueryScheduler(repository, { ...options, timeoutMs: 20, fetcher: async (_url, init) => { signal = init.signal; return new Promise(() => undefined); } });
    expect(await runner.processNext("alipay-timeout", 60)).toMatchObject({ jobId, status: "retry_wait", errorCode: "ALIPAY_ORDER_QUERY_UNCONFIRMED" }); expect(signal?.aborted).toBe(true);
    expect((await database.query("select id from payment_provider_events where payment_id=$1::uuid", [reference.localPaymentId])).rows).toHaveLength(0);
    await due(reference.localPaymentId);
    expect(await createAlipayQueryScheduler(repository, { ...options, fetcher: async url => reply(url, reference.outTradeNo) }).processNext("alipay-timeout-recovered", 60)).toMatchObject({ jobId, status: "completed", outcome: "succeeded" });
  });
}
