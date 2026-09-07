import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { paymentFingerprint, type PaymentRepository } from "../../server/context/payment.ts";
import type { Database } from "../../server/core/database.ts";
import { alipayReference } from "../../server/integrations/alipay-app-order.ts";
import { createAlipayPaymentNotificationVerifier } from "../../server/integrations/alipay-payment-notification.ts";
import { createAlipayOrderQuery } from "../../server/integrations/alipay-order-query.ts";
import { alipayQueryBody, alipayQueryResponse } from "./alipay-query.ts";
import { registerAlipayQuerySchedulerContracts } from "./alipay-query-scheduler-contracts.ts";
import { registerAlipayOrderContracts } from "./alipay-order-contracts.ts";
import { registerAlipayActionReaderContracts } from "./alipay-action-reader-contracts.ts";
import { registerAlipayCandidateContracts } from "./alipay-candidate-contracts.ts";
import { alipayVerifierOptions } from "./alipay-app.ts";
import { alipayNotification, alipayNotificationFields } from "./alipay-notification.ts";

import { registerAlipayRefundCommandContracts } from "./alipay-refund-command-contracts.ts";

import { registerAlipayRefundBusinessContracts } from "./alipay-refund-business-contracts.ts";

import { registerAlipayRefundCandidateContracts } from "./alipay-refund-candidate-contracts.ts";
import { registerRefundReviewCandidateContracts } from "./refund-review-candidate-contracts.ts";

export function registerAlipayPaymentContracts(context: () => { database: Database; repository: PaymentRepository; userId: string; storeId: string }) {
  registerAlipayQuerySchedulerContracts(context, target, intent);
  registerAlipayOrderContracts(context, target);
  registerAlipayActionReaderContracts(context, target);
  registerAlipayCandidateContracts(context, target);
  registerAlipayRefundCommandContracts(context, target);
  registerAlipayRefundBusinessContracts(context, target);
  registerAlipayRefundCandidateContracts(context, target);
  registerRefundReviewCandidateContracts("alipay", context, target);
  const options = { ...alipayVerifierOptions(), now: Date.now }, verifier = createAlipayPaymentNotificationVerifier(options);
  const china = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
  async function target() {
    const { database, userId, storeId } = context(), orderId = randomUUID(), fulfillmentId = randomUUID();
    await database.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
      values($1::uuid,$2,$3::uuid,'pending_payment','unpaid',100,100,'CNY',$4::uuid,$5,now()+interval '30 minutes')`, [orderId, `ALI-${orderId}`, userId, randomUUID(), "a".repeat(64)]);
    await database.query(`insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1::uuid,$2::uuid,$3::uuid,'Synthetic Alipay Store','pending_payment',100)`, [fulfillmentId, orderId, storeId]);
    return { orderId, fulfillmentId };
  }
  async function intent(orderId: string) {
    const { repository, userId } = context(), input = { provider: "alipay" }, key = randomUUID(), fingerprint = paymentFingerprint({ orderId, ...input });
    const reserved = await repository.reserveIntent(userId, orderId, input, key, fingerprint), reference = alipayReference(options, reserved.attempt.id);
    await repository.completeIntent(userId, reserved.attempt.id, key, fingerprint, { provider: "alipay", providerPaymentId: reference.providerPaymentId, clientAction: {}, expiresAt: reserved.order.paymentDueAt });
    return reference;
  }
  function request(outTradeNo: string, overrides: Record<string, string> = {}) {
    return alipayNotification(alipayNotificationFields({ out_trade_no: outTradeNo, total_amount: "100.00", notify_id: randomUUID(), gmt_create: china(Date.now() - 120000), gmt_payment: china(Date.now() - 60000), notify_time: china(Date.now()), ...overrides }));
  }
  function query(reference: ReturnType<typeof alipayReference>, orderId: string, overrides: Record<string, unknown> = {}) {
    const client = createAlipayOrderQuery({ ...options, transport: async () => alipayQueryResponse(JSON.stringify(alipayQueryBody({ out_trade_no: reference.outTradeNo, total_amount: "100.00", send_pay_date: china(Date.now() - 60000), ...overrides }))) });
    return client.queryPayment({ provider: "alipay", providerPaymentId: reference.providerPaymentId, localPaymentId: reference.localPaymentId, orderId, amountMinor: 10000, currency: "CNY" });
  }
  it("Alipay pending query then success and notification confirm one payment without repeated fulfillment", async () => {
    const { database, repository } = context(), order = await target(), reference = await intent(order.orderId);
    expect(await repository.applyProviderFact(await query(reference, order.orderId, { trade_status: "WAIT_BUYER_PAY", trade_no: undefined, send_pay_date: undefined }))).toMatchObject({ outcome: "pending" });
    expect((await database.query("select payment_status from orders where id=$1::uuid", [order.orderId])).rows[0]?.payment_status).toBe("unpaid");
    expect(await repository.applyProviderFact(await query(reference, order.orderId))).toMatchObject({ applied: true, outcome: "succeeded" });
    const before = (await database.query("select status,version,paid_at from orders where id=$1::uuid", [order.orderId])).rows;
    expect(await repository.applyProviderFact(verifier.verifyWebhook(request(reference.outTradeNo)))).toMatchObject({ applied: false, outcome: "succeeded" });
    expect((await database.query("select status,version,paid_at from orders where id=$1::uuid", [order.orderId])).rows).toEqual(before);
    expect((await database.query("select count(*)::text as count from commerce_outbox where event_key=$1", [`payment.confirmed:${reference.localPaymentId}`])).rows[0]?.count).toBe("1");
  });
  it("Alipay queried amount mismatch is quarantined using authenticated actual money", async () => {
    const { database, repository } = context(), order = await target(), reference = await intent(order.orderId);
    expect(await repository.applyProviderFact(await query(reference, order.orderId, { total_amount: "99.99" }))).toMatchObject({ applied: false, outcome: "amount_mismatch" });
    expect((await database.query("select status from order_fulfillments where id=$1::uuid", [order.fulfillmentId])).rows[0]?.status).toBe("pending_payment");
    expect((await database.query("select amount_minor::text,verification_method from payment_provider_events where payment_id=$1::uuid", [reference.localPaymentId])).rows[0]).toEqual({ amount_minor: "9999", verification_method: "provider_query" });
  });
  it("Alipay not-found and ambiguous CLOSED queries leave the original attempt pending with no invented fact", async () => {
    const { database } = context(), order = await target(), reference = await intent(order.orderId);
    await expect(query(reference, order.orderId, { code: "40004", sub_code: "ACQ.TRADE_NOT_EXIST" })).rejects.toMatchObject({ code: "ALIPAY_ORDER_QUERY_UNCONFIRMED" });
    await expect(query(reference, order.orderId, { trade_status: "TRADE_CLOSED", send_pay_date: undefined })).rejects.toMatchObject({ code: "ALIPAY_ORDER_QUERY_REVIEW_REQUIRED" });
    expect((await database.query("select status from payments where id=$1::uuid", [reference.localPaymentId])).rows[0]?.status).toBe("pending");
    expect((await database.query("select id from payment_provider_events where payment_id=$1::uuid", [reference.localPaymentId])).rows).toHaveLength(0);
  });
  it("Alipay query after notification preserves refunded terminal state and does not repeat fulfillment", async () => {
    const { database, repository } = context(), order = await target(), reference = await intent(order.orderId);
    await repository.applyProviderFact(verifier.verifyWebhook(request(reference.outTradeNo)));
    await database.query("update payments set status='refunded' where id=$1::uuid", [reference.localPaymentId]);
    const before = (await database.query("select status,version from order_fulfillments where id=$1::uuid", [order.fulfillmentId])).rows;
    expect(await repository.applyProviderFact(await query(reference, order.orderId))).toMatchObject({ applied: false, outcome: "succeeded" });
    expect((await database.query("select status from payments where id=$1::uuid", [reference.localPaymentId])).rows[0]?.status).toBe("refunded");
    expect((await database.query("select status,version from order_fulfillments where id=$1::uuid", [order.fulfillmentId])).rows).toEqual(before);
  });
  it("Alipay signed response for another stored payment cannot cross-bind the queried attempt", async () => {
    const { database } = context(), first = await target(), second = await target(), a = await intent(first.orderId), b = await intent(second.orderId);
    await expect(query(a, first.orderId, { out_trade_no: b.outTradeNo })).rejects.toMatchObject({ code: "ALIPAY_ORDER_QUERY_UNCONFIRMED" });
    expect((await database.query("select status from payments where id=any($1::uuid[])", [[a.localPaymentId, b.localPaymentId]])).rows).toEqual([{ status: "pending" }, { status: "pending" }]);
    expect((await database.query("select id from payment_provider_events where payment_id=any($1::uuid[])", [[a.localPaymentId, b.localPaymentId]])).rows).toHaveLength(0);
  });
  it("Alipay success and re-encoded retry pay/fulfill once and persist only de-identified evidence", async () => {
    const { database, repository } = context(), order = await target(), reference = await intent(order.orderId), input = request(reference.outTradeNo, { buyer_id: "private-buyer" });
    const fact = verifier.verifyWebhook(input);
    expect(await repository.applyProviderFact(fact)).toMatchObject({ applied: true, outcome: "succeeded", orderId: order.orderId });
    const before = (await database.query("select status,version,paid_at from orders where id=$1::uuid", [order.orderId])).rows;
    const retry = { ...input, rawBody: Buffer.from(input.rawBody.toString().split("&").reverse().join("&").replaceAll("+", "%20")) };
    expect(await repository.applyProviderFact(verifier.verifyWebhook(retry))).toMatchObject({ applied: false, replayed: true, outcome: "succeeded" });
    expect((await database.query("select status,version,paid_at from orders where id=$1::uuid", [order.orderId])).rows).toEqual(before);
    expect((await database.query("select status from order_fulfillments where id=$1::uuid", [order.fulfillmentId])).rows[0]).toEqual({ status: "paid" });
    const evidence = (await database.query("select metadata,payload_hash from payment_provider_events where payment_id=$1::uuid", [reference.localPaymentId])).rows;
    expect(evidence).toHaveLength(1); expect(evidence[0]?.payload_hash).toBe(fact.payloadHash); expect(JSON.stringify(evidence)).not.toContain("private-buyer");
  });
  it("Alipay amount mismatch records actual money without paying or fulfilling", async () => {
    const { database, repository } = context(), order = await target(), reference = await intent(order.orderId);
    expect(await repository.applyProviderFact(verifier.verifyWebhook(request(reference.outTradeNo, { total_amount: "99.99" })))).toMatchObject({ applied: false, outcome: "amount_mismatch" });
    expect((await database.query("select payment_status,payment_anomaly from orders where id=$1::uuid", [order.orderId])).rows[0]).toEqual({ payment_status: "unpaid", payment_anomaly: "amount_mismatch" });
    expect((await database.query("select status from order_fulfillments where id=$1::uuid", [order.fulfillmentId])).rows[0]).toEqual({ status: "pending_payment" });
    expect((await database.query("select amount_minor::text from payment_provider_events where payment_id=$1::uuid", [reference.localPaymentId])).rows[0]?.amount_minor).toBe("9999");
  });
  it("Alipay unknown original reference remains orphaned with no invented payment", async () => {
    const { database, repository } = context(), reference = alipayReference(options, randomUUID()), fact = verifier.verifyWebhook(request(reference.outTradeNo));
    expect(await repository.applyProviderFact(fact)).toEqual({ applied: false, replayed: false, outcome: "orphaned", orderId: null });
    expect(await repository.applyProviderFact(fact)).toMatchObject({ replayed: true, outcome: "orphaned" });
    expect((await database.query("select id from payments where id=$1::uuid", [reference.localPaymentId])).rows).toHaveLength(0);
  });
  it("Alipay foreign merchant and refund-like notifications never enter payment facts", async () => {
    const { database } = context(), order = await target(), reference = await intent(order.orderId);
    const rejected: Record<string, string>[] = [{ seller_id: "2088000000000002" }, { trade_status: "TRADE_CLOSED" }, { out_biz_no: "refund-request", refund_fee: "100.00" }];
    for (const overrides of rejected) expect(() => verifier.verifyWebhook(request(reference.outTradeNo, overrides))).toThrow();
    expect((await database.query("select status from payments where id=$1::uuid", [reference.localPaymentId])).rows[0]).toEqual({ status: "pending" });
    expect((await database.query("select id from payment_provider_events where payment_id=$1::uuid", [reference.localPaymentId])).rows).toHaveLength(0);
  });
  it("Alipay distinct paid attempts surface duplicate success without repeating fulfillment", async () => {
    const { database, repository } = context(), order = await target(), first = await intent(order.orderId), second = await intent(order.orderId);
    await repository.applyProviderFact(verifier.verifyWebhook(request(first.outTradeNo)));
    const before = (await database.query("select status,version from order_fulfillments where id=$1::uuid", [order.fulfillmentId])).rows;
    expect(await repository.applyProviderFact(verifier.verifyWebhook(request(second.outTradeNo, { trade_no: "2026090622001400000000000002" })))).toMatchObject({ applied: false, outcome: "duplicate_succeeded" });
    expect((await database.query("select status,version from order_fulfillments where id=$1::uuid", [order.fulfillmentId])).rows).toEqual(before);
  });
  it("Alipay late success is quarantined rather than entering fulfillment", async () => {
    const { database, repository } = context(), order = await target(), reference = await intent(order.orderId);
    await database.query("update orders set payment_due_at=now()-interval '2 minutes' where id=$1::uuid", [order.orderId]);
    expect(await repository.applyProviderFact(verifier.verifyWebhook(request(reference.outTradeNo)))).toMatchObject({ applied: false, outcome: "late_succeeded" });
    expect((await database.query("select status,payment_status,payment_anomaly from orders where id=$1::uuid", [order.orderId])).rows[0]).toEqual({ status: "cancelled", payment_status: "paid", payment_anomaly: "late_succeeded" });
    expect((await database.query("select status from order_fulfillments where id=$1::uuid", [order.fulfillmentId])).rows[0]?.status).not.toBe("paid");
  });
  it("Alipay later FINISHED preserves already refunded payment state and original paid timestamp", async () => {
    const { database, repository } = context(), order = await target(), reference = await intent(order.orderId);
    await repository.applyProviderFact(verifier.verifyWebhook(request(reference.outTradeNo)));
    await database.query("update payments set status='refunded' where id=$1::uuid", [reference.localPaymentId]);
    const before = (await database.query("select status,version,paid_at from orders where id=$1::uuid", [order.orderId])).rows;
    expect(await repository.applyProviderFact(verifier.verifyWebhook(request(reference.outTradeNo, { trade_status: "TRADE_FINISHED" })))).toMatchObject({ applied: false, outcome: "succeeded" });
    expect((await database.query("select status from payments where id=$1::uuid", [reference.localPaymentId])).rows[0]).toEqual({ status: "refunded" });
    expect((await database.query("select status,version,paid_at from orders where id=$1::uuid", [order.orderId])).rows).toEqual(before);
  });
  it("Alipay reused notify id with changed signed amount is recorded as an anomaly, not hidden by replay", async () => {
    const { database, repository } = context(), order = await target(), reference = await intent(order.orderId), notifyId = randomUUID();
    await repository.applyProviderFact(verifier.verifyWebhook(request(reference.outTradeNo, { notify_id: notifyId })));
    expect(await repository.applyProviderFact(verifier.verifyWebhook(request(reference.outTradeNo, { notify_id: notifyId, total_amount: "99.99" })))).toMatchObject({ replayed: false, outcome: "amount_mismatch" });
    expect((await database.query("select outcome from payment_provider_events where payment_id=$1::uuid order by amount_minor", [reference.localPaymentId])).rows).toEqual([{ outcome: "amount_mismatch" }, { outcome: "succeeded" }]);
    expect((await database.query("select status from payments where id=$1::uuid", [reference.localPaymentId])).rows[0]).toEqual({ status: "succeeded" });
  });
}
