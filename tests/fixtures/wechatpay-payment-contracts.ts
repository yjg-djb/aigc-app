import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { paymentFingerprint, type PaymentRepository } from "../../server/context/payment.ts";
import type { Database } from "../../server/core/database.ts";
import { createWechatpayPaymentFactVerifier, createWechatpayPaymentReference } from "../../server/integrations/wechatpay-payment-fact.ts";
import { createWechatpayNotificationFixture } from "./wechatpay-notification.ts";
import { createWechatpayQueryFixture } from "./wechatpay-query.ts";
import { createWechatpayOrderQuery } from "../../server/integrations/wechatpay-order-query.ts";
import { createWechatpayQueryScheduler } from "../../server/orchestration/wechatpay-query-scheduler.ts";
import { registerWechatpayPrepayContracts } from "./wechatpay-prepay-contracts.ts";
import { registerWechatpayCandidateContracts } from "./wechatpay-candidate-contracts.ts";
import { registerWechatpayRefundCommandContracts } from "./wechatpay-refund-command-contracts.ts";
import { registerWechatpayRefundBusinessContracts } from "./wechatpay-refund-business-contracts.ts";
import { registerWechatpayRefundNotificationContracts } from "./wechatpay-refund-notification-contracts.ts";
import { registerWechatpayRefundCandidateContracts } from "./wechatpay-refund-candidate-contracts.ts";
import { registerRefundReviewCandidateContracts } from "./refund-review-candidate-contracts.ts";

export function registerWechatpayPaymentContracts(context: () => { database: Database; repository: PaymentRepository; userId: string; storeId: string }) {
  registerWechatpayPrepayContracts(context, order);
  registerWechatpayCandidateContracts(context, order);
  registerWechatpayRefundCommandContracts(context, order);
  registerWechatpayRefundBusinessContracts(context, order);
  registerWechatpayRefundNotificationContracts(context, order);
  registerWechatpayRefundCandidateContracts(context, order);
  registerRefundReviewCandidateContracts("wechatpay", context, order);
  const fixture = createWechatpayNotificationFixture(), verifier = createWechatpayPaymentFactVerifier(fixture.options);
  async function order() {
    const { database, userId, storeId } = context(), orderId = randomUUID(), fulfillmentId = randomUUID();
    await database.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
      values($1::uuid,$2,$3::uuid,'pending_payment','unpaid',100,100,'CNY',$4::uuid,$5,now()+interval '30 minutes')`, [orderId, `WX-${orderId}`, userId, randomUUID(), "a".repeat(64)]);
    await database.query(`insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1::uuid,$2::uuid,$3::uuid,'Synthetic WeChat Store','pending_payment',100)`, [fulfillmentId, orderId, storeId]);
    return { orderId, fulfillmentId };
  }
  async function intent(orderId: string) {
    const { repository, userId } = context(), input = { provider: "wechatpay" }, key = randomUUID(), fingerprint = paymentFingerprint({ orderId, ...input });
    const reserved = await repository.reserveIntent(userId, orderId, input, key, fingerprint);
    const reference = createWechatpayPaymentReference(fixture.options.merchantId, reserved.attempt.id);
    await repository.completeIntent(userId, reserved.attempt.id, key, fingerprint, { provider: "wechatpay", providerPaymentId: reference.providerPaymentId, clientAction: { prepayId: "synthetic-prepay" }, expiresAt: reserved.order.paymentDueAt });
    return { reference, key, fingerprint };
  }
  it("applies an authenticated WeChat notification once and preserves stable intent recovery", async () => {
    const { database, repository, userId } = context(), target = await order(), prepared = await intent(target.orderId);
    const input = fixture.request({ outTradeNo: prepared.reference.outTradeNo, eventId: "EV-wechat-success", payerTotalMinor: 8000 });
    const fact = verifier.verifyWebhook(input);
    expect(await repository.applyProviderFact(fact)).toMatchObject({ applied: true, replayed: false, outcome: "succeeded", orderId: target.orderId });
    const before = (await database.query("select status,version,paid_at from orders where id=$1::uuid", [target.orderId])).rows;
    expect(await repository.applyProviderFact(verifier.verifyWebhook(input))).toMatchObject({ applied: false, replayed: true, outcome: "succeeded" });
    expect((await database.query("select status,version,paid_at from orders where id=$1::uuid", [target.orderId])).rows).toEqual(before);
    const recovered = await repository.intentByIdempotencyKey(userId, target.orderId, prepared.key);
    expect(recovered).toMatchObject({ id: prepared.reference.localPaymentId, providerPaymentId: prepared.reference.providerPaymentId, status: "succeeded" });
    const rows = (await database.query<{ amount_minor: string; metadata: Record<string, unknown> }>("select amount_minor,metadata from payment_provider_events where payment_id=$1::uuid", [prepared.reference.localPaymentId])).rows;
    expect(rows).toHaveLength(1); expect(Number(rows[0]!.amount_minor)).toBe(10_000);
    expect(rows[0]!.metadata).toMatchObject({ payer_total_minor: 8000, transaction_id: "4200000000000000000000000001" });
  });
  it("records actual WeChat amount mismatch without paying or fulfilling the order", async () => {
    const { database, repository } = context(), target = await order(), prepared = await intent(target.orderId);
    const fact = verifier.verifyWebhook(fixture.request({ outTradeNo: prepared.reference.outTradeNo, eventId: "EV-wechat-mismatch", totalMinor: 9999 }));
    expect(await repository.applyProviderFact(fact)).toMatchObject({ applied: false, outcome: "amount_mismatch", orderId: target.orderId });
    expect((await database.query("select payment_status,payment_anomaly from orders where id=$1::uuid", [target.orderId])).rows[0]).toMatchObject({ payment_status: "unpaid", payment_anomaly: "amount_mismatch" });
    expect((await database.query("select status from order_fulfillments where id=$1::uuid", [target.fulfillmentId])).rows[0]).toEqual({ status: "pending_payment" });
    expect((await database.query<{ amount_minor: string }>("select amount_minor from payment_provider_events where payment_id=$1::uuid", [prepared.reference.localPaymentId])).rows.map(row => Number(row.amount_minor))).toEqual([9999]);
  });
  it("keeps a verified but unknown WeChat reference orphaned with no invented local binding", async () => {
    const { database, repository } = context(), reference = createWechatpayPaymentReference(fixture.options.merchantId, randomUUID());
    const fact = verifier.verifyWebhook(fixture.request({ outTradeNo: reference.outTradeNo, eventId: "EV-wechat-orphan" }));
    expect(await repository.applyProviderFact(fact)).toEqual({ applied: false, replayed: false, outcome: "orphaned", orderId: null });
    expect((await database.query("select id from payments where id=$1::uuid", [reference.localPaymentId])).rows).toHaveLength(0);
    expect((await database.query("select payment_id,order_id,outcome from payment_provider_events where provider='wechatpay' and provider_event_id=$1", [fact.providerEventId])).rows[0]).toEqual({ payment_id: null, order_id: null, outcome: "orphaned" });
  });
  it("rejects a signed foreign merchant before any fact reaches the local payment repository", async () => {
    const { database } = context(), target = await order(), prepared = await intent(target.orderId);
    expect(() => verifier.verifyWebhook(fixture.request({ outTradeNo: prepared.reference.outTradeNo, merchantId: "1900000002", eventId: "EV-wechat-foreign" }))).toThrowError(expect.objectContaining({ code: "WECHATPAY_NOTIFICATION_MERCHANT_MISMATCH" }));
    expect((await database.query("select status from payments where id=$1::uuid", [prepared.reference.localPaymentId])).rows[0]).toEqual({ status: "pending" });
    expect((await database.query("select id from payment_provider_events where payment_id=$1::uuid", [prepared.reference.localPaymentId])).rows).toHaveLength(0);
  });
  it("keeps two attempts distinct and records duplicate payment without repeating fulfillment", async () => {
    const { database, repository } = context(), target = await order(), first = await intent(target.orderId), second = await intent(target.orderId);
    expect(first.reference.outTradeNo).not.toBe(second.reference.outTradeNo);
    expect(await repository.applyProviderFact(verifier.verifyWebhook(fixture.request({ outTradeNo: first.reference.outTradeNo, eventId: "EV-wechat-first" })))).toMatchObject({ applied: true, outcome: "succeeded" });
    const before = (await database.query("select status,version from order_fulfillments where id=$1::uuid", [target.fulfillmentId])).rows;
    expect(await repository.applyProviderFact(verifier.verifyWebhook(fixture.request({ outTradeNo: second.reference.outTradeNo, eventId: "EV-wechat-second", transactionId: "4200000000000000000000000002" })))).toMatchObject({ applied: false, outcome: "duplicate_succeeded" });
    expect((await database.query("select status,version from order_fulfillments where id=$1::uuid", [target.fulfillmentId])).rows).toEqual(before);
  });
  it("reconciles signed query progress and concurrent notification success without duplicate fulfillment", async () => {
    const { database, repository } = context(), target = await order(), prepared = await intent(target.orderId), queryFixture = createWechatpayQueryFixture();
    let state = "NOTPAY";
    const query = createWechatpayOrderQuery({ ...queryFixture.options, transport: async () => queryFixture.response(queryFixture.transaction(prepared.reference.outTradeNo, state)) });
    const request = { localPaymentId: prepared.reference.localPaymentId, orderId: target.orderId, provider: "wechatpay", providerPaymentId: prepared.reference.providerPaymentId, amountMinor: 10000, currency: "CNY" };
    expect(await repository.applyProviderFact(await query.queryPayment(request))).toMatchObject({ outcome: "pending" });
    expect((await database.query("select payment_status from orders where id=$1::uuid", [target.orderId])).rows[0]).toEqual({ payment_status: "unpaid" });
    state = "SUCCESS";
    const queryFact = await query.queryPayment(request), notification = verifier.verifyWebhook(fixture.request({ outTradeNo: prepared.reference.outTradeNo, eventId: "EV-query-race" }));
    const results = await Promise.all([repository.applyProviderFact(queryFact), repository.applyProviderFact(notification)]);
    expect(results.filter(result => result.applied)).toHaveLength(1);
    const settled = (await database.query("select status,version from order_fulfillments where id=$1::uuid", [target.fulfillmentId])).rows;
    expect((await database.query("select payment_status from orders where id=$1::uuid", [target.orderId])).rows[0]).toEqual({ payment_status: "paid" });
    expect(await repository.applyProviderFact(queryFact)).toMatchObject({ applied: false, replayed: true });
    expect((await database.query("select status,version from order_fulfillments where id=$1::uuid", [target.fulfillmentId])).rows).toEqual(settled);
  });
  it("records an authenticated query amount mismatch without settling", async () => {
    const { database, repository } = context(), target = await order(), prepared = await intent(target.orderId), queryFixture = createWechatpayQueryFixture();
    const transaction = queryFixture.transaction(prepared.reference.outTradeNo);
    const query = createWechatpayOrderQuery({ ...queryFixture.options, transport: async () => queryFixture.response({ ...transaction, amount: { ...transaction.amount, total: 9999 } }) });
    const fact = await query.queryPayment({ localPaymentId: prepared.reference.localPaymentId, orderId: target.orderId, provider: "wechatpay", providerPaymentId: prepared.reference.providerPaymentId, amountMinor: 10000, currency: "CNY" });
    expect(await repository.applyProviderFact(fact)).toMatchObject({ applied: false, outcome: "amount_mismatch" });
    expect((await database.query("select payment_status,payment_anomaly from orders where id=$1::uuid", [target.orderId])).rows[0]).toEqual({ payment_status: "unpaid", payment_anomaly: "amount_mismatch" });
  });
  it("runs persisted WeChat jobs through HTTP, preserves unknown outcomes, then settles a signed success", async () => {
    const { database, repository } = context(), target = await order(), prepared = await intent(target.orderId), queryFixture = createWechatpayQueryFixture();
    const due = async () => (await database.query<{ id: string }>("update payment_query_jobs set next_attempt_at=now()-interval '2 days' where payment_id=$1::uuid returning id", [prepared.reference.localPaymentId])).rows[0]!.id;
    const jobId = await due(); let phase = "NOTPAY", calls = 0;
    const runner = createWechatpayQueryScheduler(repository, { ...queryFixture.options, timeoutMs: 5000,
      fetcher: async (url, init) => {
        calls++; expect(url).toBe(`https://api.mch.weixin.qq.com/v3/pay/transactions/out-trade-no/${prepared.reference.outTradeNo}?mchid=1900000001`);
        expect(init.method).toBe("GET"); expect(init).not.toHaveProperty("body");
        if (phase === "NETWORK_ERROR") throw new Error("private network diagnostic");
        const signed = queryFixture.response(queryFixture.transaction(prepared.reference.outTradeNo, phase));
        const response = new Response(signed.rawBody, { status: 200, headers: signed.headers }); Object.defineProperty(response, "url", { value: url }); return response;
      } });
    expect(await runner.processNext("wechat-query-fixture", 60)).toMatchObject({ claimed: true, jobId, status: "retry_wait", outcome: "pending" });
    phase = "NETWORK_ERROR"; await due();
    expect(await runner.processNext("wechat-query-fixture", 60)).toMatchObject({ claimed: true, jobId, status: "retry_wait", outcome: null, errorCode: "WECHATPAY_ORDER_QUERY_UNCONFIRMED" });
    expect((await database.query("select payment_status from orders where id=$1::uuid", [target.orderId])).rows[0]).toEqual({ payment_status: "unpaid" });
    expect((await database.query("select status from payments where id=$1::uuid", [prepared.reference.localPaymentId])).rows[0]).toEqual({ status: "pending" });
    const failed = (await database.query<{ last_error_message: string; last_error_retryable: boolean }>("select last_error_message,last_error_retryable from payment_query_jobs where id=$1::uuid", [jobId])).rows[0]!;
    expect(failed.last_error_retryable).toBe(true); expect(failed.last_error_message).not.toContain("private");
    phase = "SUCCESS"; await due();
    expect(await runner.processNext("wechat-query-fixture", 60)).toMatchObject({ claimed: true, jobId, status: "completed", outcome: "succeeded", errorCode: null });
    expect(calls).toBe(3);
    expect((await database.query("select payment_status from orders where id=$1::uuid", [target.orderId])).rows[0]).toEqual({ payment_status: "paid" });
    expect((await database.query("select status,attempt_count,lease_owner from payment_query_jobs where id=$1::uuid", [jobId])).rows[0]).toEqual({ status: "completed", attempt_count: 3, lease_owner: null });
  });
  it("keeps a scheduled query pending when its signed response belongs to another order", async () => {
    const { database, repository } = context(), target = await order(), prepared = await intent(target.orderId), queryFixture = createWechatpayQueryFixture();
    const jobId = (await database.query<{ id: string }>("update payment_query_jobs set next_attempt_at=now()-interval '3 days' where payment_id=$1::uuid returning id", [prepared.reference.localPaymentId])).rows[0]!.id;
    let calls = 0;
    const runner = createWechatpayQueryScheduler(repository, { ...queryFixture.options, timeoutMs: 5000, fetcher: async url => {
      calls++; const signed = queryFixture.response(queryFixture.transaction(createWechatpayPaymentReference(queryFixture.options.merchantId, randomUUID()).outTradeNo));
      const response = new Response(signed.rawBody, { status: 200, headers: signed.headers }); Object.defineProperty(response, "url", { value: url }); return response;
    } });
    expect(await runner.processNext("wechat-query-foreign", 60)).toMatchObject({ jobId, status: "retry_wait", errorCode: "WECHATPAY_ORDER_QUERY_UNCONFIRMED" });
    expect(calls).toBe(1);
    expect((await database.query("select payment_status from orders where id=$1::uuid", [target.orderId])).rows[0]).toEqual({ payment_status: "unpaid" });
    expect((await database.query("select id from payment_provider_events where payment_id=$1::uuid", [prepared.reference.localPaymentId])).rows).toHaveLength(0);
  });
}
