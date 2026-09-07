import { randomUUID } from "node:crypto";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { createRefundReviewApi, type RefundProvider } from "../../src/app/features/admin/refundReviewApi";
import { useRefundReview } from "../../src/app/features/admin/useRefundReview";
import { createRefundReviewCandidate } from "./refund-review-candidate.ts";

const signal = () => new AbortController().signal;
const note = "Synthetic authorized original refund review";
type Scenario = Awaited<ReturnType<typeof createRefundReviewCandidate>>;
export function registerRefundReviewCandidateContracts(provider: RefundProvider, ...args: Parameters<typeof createRefundReviewCandidate>[1]) {
  async function check(run: (s: Scenario) => Promise<void>) { const s = await createRefundReviewCandidate(provider, args); try { await run(s); } finally { s.close(); } }
  async function dispatched(s: Scenario) { const id = await s.prepare(); expect((await s.run()).status).toBe("retry_wait"); return id; }
  const reviews = (s: Scenario) => s.requests.filter(r => r.path.endsWith("/recheck"));
  async function receiptCount(s: Scenario, id: string) { return Number((await s.database.query("select count(*)::text as count from after_sale_idempotency where actor_id=$1::uuid and scope=$2", [s.adminId, `${provider}-refund-recheck:${id}`])).rows[0]!.count); }
  async function assertSettledOnce(s: Scenario, id: string) {
    expect(await s.stock()).toBe(11);
    expect((await s.database.query("select status from after_sale_requests where id=$1::uuid", [s.saleId])).rows[0]!.status).toBe("refund_confirmed");
    expect((await s.database.query("select status from payments where id=$1::uuid", [s.paymentId])).rows[0]!.status).toBe("refunded");
    expect((await s.database.query("select status from order_fulfillments where id=$1::uuid", [s.fulfillmentId])).rows[0]!.status).toBe("refunded");
    expect((await s.database.query("select entry_type,amount from store_settlement_entries where payment_refund_id=$1::uuid order by entry_type", [id])).rows).toEqual([
      { entry_type: "commission_refund", amount: (100 * Number((await s.database.query("select commission_rate from stores where id=(select store_id from after_sale_requests where id=$1::uuid)", [s.saleId])).rows[0]!.commission_rate)).toFixed(2) },
      { entry_type: "refund", amount: "-100.00" },
    ]);
    expect((await s.database.query("select count(*)::text as count from commerce_outbox where event_key=$1", [`${provider}-refund-applied:${id}`])).rows[0]!.count).toBe("1");
  }
  it(`${provider} admin client traverses preparation, list, original review and authoritative full-refund settlement`, () => check(async s => {
    const id = await s.prepare();
    expect(await s.client.list(signal())).toEqual([expect.objectContaining({ refundId: id, amountMinor: 10000, workStatus: "scheduled", dispatched: false })]);
    expect(s.calls).toEqual([]); expect((await s.run()).status).toBe("retry_wait");
    expect(await s.client.read(id, signal())).toMatchObject({ refundStatus: "processing", dispatched: true });
    expect(await s.stock()).toBe(10); const command = { refundId: id, key: randomUUID(), note };
    await s.client.recheck(command, signal()); expect(await s.client.read(id, signal())).toMatchObject({ refundStatus: "processing", workStatus: "scheduled" });
    s.advance(); s.confirmed(); expect((await s.run()).status).toBe("completed");
    expect(await s.client.read(id, signal())).toMatchObject({ refundStatus: "succeeded", workStatus: "completed", nextAttemptAt: null });
    await s.client.recheck(command, signal()); expect((await s.run()).status).toBe("idle"); await assertSettledOnce(s, id);
    expect(s.calls).toEqual(provider === "alipay" ? ["alipay.trade.refund", "alipay.trade.fastpay.refund.query"] : ["POST", "GET"]);
    expect(s.requests.every(r => r.cache?.includes("no-store"))).toBe(true);
    for (const r of s.requests.filter(r => r.method === "GET")) for (const secret of ["privateKey", "fingerprint", "workerId", "transactionId"]) expect(JSON.stringify(r.payload)).not.toContain(secret);
  }));
  it(`${provider} real review hook retries the same committed operation after its HTTP receipt is lost`, () => check(async s => {
    const id = await dispatched(s), view = renderHook(() => useRefundReview(s.client));
    try {
      await waitFor(() => expect(view.result.current.rows).not.toBeNull()); await act(() => view.result.current.open(id));
      s.loseNext("recheck-receipt"); await act(() => view.result.current.recheck(note));
      expect(view.result.current.intent?.accepted).toBe(false); expect(view.result.current.error).toContain("尚未确认"); expect(await receiptCount(s, id)).toBe(1);
      await act(() => view.result.current.recheck("This replacement note must not change the original operation"));
      expect(view.result.current.intent).toBeNull(); expect(reviews(s)).toHaveLength(2);
      expect(reviews(s)[0]!.key).toBe(reviews(s)[1]!.key); expect(reviews(s)[0]!.body).toBe(reviews(s)[1]!.body); expect(reviews(s)[1]!.payload).toEqual({ replayed: true });
      expect(await receiptCount(s, id)).toBe(1); expect(view.result.current.detail?.refundStatus).toBe("processing");
      s.advance(); s.confirmed(); await s.run(); await act(() => view.result.current.open(id));
      expect(view.result.current.detail?.refundStatus).toBe("succeeded"); await assertSettledOnce(s, id); expect(s.calls).toHaveLength(2);
    } finally { view.unmount(); }
  }));
  it(`${provider} real review hook only re-reads when a committed recheck is accepted but detail delivery fails`, () => check(async s => {
    const id = await dispatched(s), view = renderHook(() => useRefundReview(s.client));
    try {
      await waitFor(() => expect(view.result.current.rows).not.toBeNull()); await act(() => view.result.current.open(id));
      s.loseNext("detail"); await act(() => view.result.current.recheck(note));
      expect(view.result.current.intent?.accepted).toBe(true); expect(view.result.current.error).toContain("重读状态");
      await act(() => view.result.current.recheck(note)); expect(reviews(s)).toHaveLength(1); expect(await receiptCount(s, id)).toBe(1); expect(view.result.current.intent).toBeNull();
      expect(view.result.current.detail?.refundStatus).toBe("processing"); expect(s.calls).toHaveLength(1);
    } finally { view.unmount(); }
  }));
  it(`${provider} real admin API observes database role revocation on list, detail and recheck`, () => check(async s => {
    const id = await dispatched(s); await s.database.query("update account_roles set active=false where user_id=$1::uuid", [s.adminId]);
    for (const request of [() => s.client.list(signal()), () => s.client.read(id, signal()), () => s.client.recheck({ refundId: id, key: randomUUID(), note }, signal())]) await expect(request()).rejects.toMatchObject({ code: `${provider.toUpperCase()}_REFUND_APPROVAL_UNAVAILABLE` });
    expect(await receiptCount(s, id)).toBe(0); expect(s.calls).toHaveLength(1); expect(s.requests.slice(-3).every(r => r.cache?.includes("no-store"))).toBe(true);
  }));
  it(`${provider} rejects a late real database response after the client session is revoked without another request`, () => check(async s => {
    await s.prepare(); const before = s.requests.length; s.loseNext("session");
    await expect(s.client.list(signal())).rejects.toMatchObject({ status: 401, code: "API_SESSION_CHANGED" });
    await expect(s.client.list(signal())).rejects.toMatchObject({ code: "API_SESSION_CHANGED" }); expect(s.requests).toHaveLength(before + 1); expect(s.calls).toEqual([]);
  }));
  it.each([{ role: "consumer" as const }, { assuranceLevel: "aal1" as const }])(`${provider} rejects weak server authority before writing a review: %j`, override => check(async s => {
    const id = await dispatched(s); s.actor({ ...s.principal, ...override });
    await expect(s.client.recheck({ refundId: id, key: randomUUID(), note }, signal())).rejects.toMatchObject({ status: 403 });
    expect(await receiptCount(s, id)).toBe(0); expect(s.calls).toHaveLength(1);
  }));
  it(`${provider} cannot route an existing refund through the other channel or read an unrelated refund`, () => check(async s => {
    const id = await s.prepare(), other = createRefundReviewApi(s.scope, provider === "alipay" ? "wechatpay" : "alipay");
    await expect(other.read(id, signal())).rejects.toMatchObject({ status: 404 });
    await expect(s.client.read(randomUUID(), signal())).rejects.toMatchObject({ code: `${provider.toUpperCase()}_REFUND_OPERATION_NOT_FOUND` });
    expect(s.calls).toEqual([]); expect(await s.stock()).toBe(10);
  }));
}
