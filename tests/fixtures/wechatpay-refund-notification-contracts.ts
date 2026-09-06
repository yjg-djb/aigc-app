import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createWechatpayRefundBusinessFixture } from "./wechatpay-refund-business-contracts.ts";
import { createWechatpayRefundNotificationFixture } from "./wechatpay-refund-notification.ts";
import { createPostgresWechatpayRefundNotificationRepository } from "../../server/storage/postgres/wechatpay-refund-notification-repository.ts";
import { createWechatpayRefundNotificationService } from "../../server/orchestration/wechatpay-refund-notification-service.ts";

export function registerWechatpayRefundNotificationContracts(...args: Parameters<typeof createWechatpayRefundBusinessFixture>) {
  const setup = createWechatpayRefundBusinessFixture(...args);
  async function ready(dispatch = true) {
    const s = await setup(), auth = await s.prepare(), f = createWechatpayRefundNotificationFixture(s.options.now!());
    const repository = createPostgresWechatpayRefundNotificationRepository(s.database);
    // Each synthetic HTTP fixture owns one refund; keep other fixtures' valid pending work out of its transport.
    const service = () => {
      const fresh = createPostgresWechatpayRefundNotificationRepository(s.database);
      return createWechatpayRefundNotificationService({ ...fresh, async pending(merchantId, limit) { return (await fresh.pending(merchantId, limit)).filter(id => id === auth.refundId); } }, s.service(), f.options);
    };
    const request = (value: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}) => f.request({ out_trade_no: s.paymentId.replaceAll("-", ""), out_refund_no: auth.refundId.replaceAll("-", ""), refund_id: `R${s.saleId.replaceAll("-", "").slice(0, 30)}`, ...value }, { id: `EV-${s.saleId.replaceAll("-", "")}`, ...envelope });
    if (dispatch) await s.service().reconcile(auth.refundId);
    return { ...s, auth, f, repository, notifications: service, request };
  }
  it("durably receives a refund notification without financial projection or callback network work", async () => {
    const s = await ready(); expect(await s.notifications().receive(s.request())).toMatchObject({ refundId: s.auth.refundId, replayed: false, terminal: false });
    expect(s.calls).toEqual(["POST"]); expect((await s.repository.pending(s.f.options.merchantId, 50))).toContain(s.auth.refundId);
    expect((await s.database.query("select status from payment_refunds where id=$1::uuid", [s.auth.refundId])).rows[0]!.status).toBe("processing");
    const rows = (await s.database.query("select metadata from payment_refund_events where refund_id=$1::uuid and event_type='wechatpay_refund_notification'", [s.auth.refundId])).rows;
    expect(rows).toHaveLength(1); expect(JSON.stringify(rows)).not.toContain("private destination");
  });
  it("semantically deduplicates a re-encrypted notification with the same event ID", async () => {
    const s = await ready(); await s.notifications().receive(s.request());
    expect((await s.notifications().receive(s.request())).replayed).toBe(true);
    expect((await s.database.query("select id from payment_refund_events where refund_id=$1::uuid and event_type='wechatpay_refund_notification'", [s.auth.refundId])).rows).toHaveLength(1);
  });
  it("rejects changed content under an already received notification ID", async () => {
    const s = await ready(); await s.notifications().receive(s.request());
    await expect(s.notifications().receive(s.request({ refund_status: "ABNORMAL" }))).rejects.toMatchObject({ code: "WECHATPAY_REFUND_NOTIFICATION_CONFLICT" });
  });
  it("serializes concurrent notification replay into one immutable receipt", async () => {
    const s = await ready(), results = await Promise.all([s.notifications().receive(s.request()), s.notifications().receive(s.request())]);
    expect(results.map(r => r.replayed).sort()).toEqual([false, true]);
  });
  it("recovers a durable notification in a new instance and completes the saved original refund", async () => {
    const s = await ready(); await s.notifications().receive(s.request()); s.state("SUCCESS");
    const results = await s.notifications().recoverPending(50); expect(results.find(r => r.refundId === s.auth.refundId)?.status).toBe("succeeded");
    expect(s.calls.filter(c => c === "POST")).toHaveLength(1); expect(s.calls).toContain("GET");
    expect(await s.repository.pending(s.f.options.merchantId, 50)).not.toContain(s.auth.refundId);
    await s.notifications().recoverPending(50); expect(s.calls.filter(c => c === "POST")).toHaveLength(1);
  });
  it("preserves pending work after query failure and recovers without changing refund number", async () => {
    const s = await ready(); await s.notifications().receive(s.request());
    const failing = createWechatpayRefundNotificationService(s.repository, { async reconcile() { throw new Error("Synthetic query unavailable"); } }, s.f.options);
    await expect(failing.recoverPending(50)).rejects.toThrow("Synthetic query unavailable");
    expect(await s.repository.pending(s.f.options.merchantId, 50)).toContain(s.auth.refundId);
    s.state("SUCCESS"); expect((await s.notifications().recoverPending(50)).find(r => r.refundId === s.auth.refundId)?.status).toBe("succeeded");
  });
  it("records delayed abnormal notification after query settlement without reopening financial effects", async () => {
    const s = await ready(); s.state("SUCCESS"); await s.service().reconcile(s.auth.refundId);
    expect(await s.notifications().receive(s.request({ refund_status: "ABNORMAL" }))).toMatchObject({ terminal: true });
    expect(await s.repository.pending(s.f.options.merchantId, 50)).not.toContain(s.auth.refundId);
    expect((await s.database.query("select status from after_sale_requests where id=$1::uuid", [s.saleId])).rows[0]!.status).toBe("refund_confirmed");
    expect((await s.database.query("select id from store_settlement_entries where payment_refund_id=$1::uuid", [s.auth.refundId])).rows).toHaveLength(2);
  });
  it("accepts out-of-order notifications without regressing the authenticated query state", async () => {
    const s = await ready(); await s.notifications().receive(s.request());
    await s.notifications().receive(s.request({ refund_status: "ABNORMAL" }, { id: "EV-old-abnormal", create_time: new Date(s.f.now - 2000).toISOString() }));
    s.state("SUCCESS"); await s.service().reconcile(s.auth.refundId);
    expect((await s.database.query("select status from payment_refunds where id=$1::uuid", [s.auth.refundId])).rows[0]!.status).toBe("succeeded");
  });
  it.each([
    { transaction_id: "foreign-transaction" }, { refund_id: "foreign-refund" },
    { out_trade_no: "32345678123442348234123456789abc" },
    { amount: { total: 10000, refund: 4999, payer_total: 8000, payer_refund: 4000 } },
  ])("rejects authenticated but mismatched refund binding: %j", value => (async () => {
    const s = await ready(); await expect(s.notifications().receive(s.request(value))).rejects.toMatchObject({ code: "WECHATPAY_REFUND_NOTIFICATION_CONFLICT" });
    expect((await s.database.query("select id from payment_refund_events where refund_id=$1::uuid and event_type='wechatpay_refund_notification'", [s.auth.refundId])).rows).toHaveLength(0);
  })());
  it("rejects an unknown refund and a notification before permanent dispatch", async () => {
    const s = await ready(false);
    await expect(s.notifications().receive(s.request())).rejects.toMatchObject({ code: "WECHATPAY_REFUND_NOTIFICATION_CONFLICT" });
    await expect(s.notifications().receive(s.request({ out_refund_no: randomUUID().replaceAll("-", "") }))).rejects.toMatchObject({ code: "WECHATPAY_REFUND_NOTIFICATION_CONFLICT" });
    expect(s.calls).toEqual([]);
  });
  it("binds the first query to a notification received after a lost POST response", async () => {
    const s = await ready(false); s.lose(); await expect(s.service().reconcile(s.auth.refundId)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_OUTCOME_UNKNOWN" });
    await s.notifications().receive(s.request({ refund_id: "different-channel-refund" })); s.state("SUCCESS");
    await expect(s.service().reconcile(s.auth.refundId)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_COMMAND_CONFLICT" });
    expect((await s.database.query("select status from payment_refunds where id=$1::uuid", [s.auth.refundId])).rows[0]!.status).toBe("processing"); expect(s.calls).toEqual(["POST", "GET"]);
  });
  it("serializes a notification racing a successful query without repeating settlement", async () => {
    const s = await ready(); s.state("SUCCESS"); await Promise.all([s.notifications().receive(s.request()), s.service().reconcile(s.auth.refundId)]);
    expect((await s.database.query("select id from store_settlement_entries where payment_refund_id=$1::uuid", [s.auth.refundId])).rows).toHaveLength(2);
    expect(await s.repository.pending(s.f.options.merchantId, 50)).not.toContain(s.auth.refundId);
  });
}
