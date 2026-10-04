// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { DatabaseQueryResult } from "../../server/core/database.ts";
import { lockRefundOrderProjection, projectSuccessfulRefundOrder } from "../../server/storage/postgres/refund-order-projection.ts";

function transaction(responses: readonly (readonly object[])[]) {
  let index = 0;
  const observed = vi.fn<(sql: string, parameters?: readonly unknown[]) => Promise<DatabaseQueryResult<object>>>()
    .mockImplementation(async () => { const rows = responses[index++] ?? []; return { rows, rowCount: rows.length }; });
  return { observed, async query<Row extends object>(sql: string, parameters?: readonly unknown[]): Promise<DatabaseQueryResult<Row>> {
    const result = await observed(sql, parameters);
    return { rows: result.rows as readonly Row[], rowCount: result.rowCount };
  } };
}
const sale = { id: "sale", order_id: "order", user_id: "user" };
const payment = { id: "payment", order_id: "order", provider: "alipay" };
const order = { id: "order", user_id: "user" };
const refund = { id: "refund", after_sale_id: "sale", payment_id: "payment", order_id: "order", provider: "alipay" };
function money(overrides: object = {}) {
  return { id: "order", status: "paid", payment_status: "paid", source_count: 1, source_id: "payment", source_consistent: true,
    refunds_consistent: true, refunded_amount_positive: true, full_refund: true, fulfillments: ["refunded"], ...overrides };
}

describe("successful refund order projection", () => {
  it("locks sale, payment, parent order and refund in that order without taking FK-conflicting key locks", async () => {
    const tx = transaction([[sale], [payment], [order], [refund]]);
    await expect(lockRefundOrderProjection(tx, "refund", refund)).resolves.toEqual({ sale, payment, order, refund });
    expect(tx.observed.mock.calls.map(call => call[0])).toEqual([
      "select * from after_sale_requests where id=$1::uuid for no key update", "select * from payments where id=$1::uuid for no key update",
      "select * from orders where id=$1::uuid for no key update", "select * from payment_refunds where id=$1::uuid for no key update",
    ]);
    expect(tx.observed.mock.calls.map(call => call[1])).toEqual([["sale"], ["payment"], ["order"], ["refund"]]);
  });
  it.each([
    { after_sale_id: "different" }, { payment_id: "different" }, { order_id: "different" }, { provider: "stripe" },
  ])("refuses changed refund bindings after the lock: %j", async change => {
    const tx = transaction([[sale], [payment], [order], [{ ...refund, ...change }]]);
    await expect(lockRefundOrderProjection(tx, "refund", refund)).rejects.toMatchObject({ code: "REFUND_ORDER_PROJECTION_CONFLICT" });
  });
  it("refuses payment/order identity drift and owner drift", async () => {
    await expect(lockRefundOrderProjection(transaction([[sale], [{ ...payment, order_id: "different" }]]), "refund", refund)).rejects.toThrow();
    await expect(lockRefundOrderProjection(transaction([[sale], [payment], [{ ...order, user_id: "different" }], [refund]]), "refund", refund)).rejects.toThrow();
  });
  it("writes both terminal statuses only for exactly covered original money and preserves the first confirmation time", async () => {
    const tx = transaction([[money()], [{ id: "order" }]]);
    await projectSuccessfulRefundOrder(tx, "order", "payment");
    expect(tx.observed.mock.calls[1]![1]).toEqual(["order", "refunded", "refunded"]);
    expect(tx.observed.mock.calls[1]![0]).toContain("coalesce(refunded_at,now())");
    expect(tx.observed.mock.calls[1]![0]).toContain("status is distinct from $2");
  });
  it.each([
    { source_count: 0 }, { source_count: 2 }, { source_id: "different" }, { source_consistent: false },
    { refunds_consistent: false }, { refunded_amount_positive: false }, { fulfillments: [] },
  ])("fails closed without updating the order on inconsistent money: %j", async change => {
    const tx = transaction([[money(change)]]);
    await expect(projectSuccessfulRefundOrder(tx, "order", "payment")).rejects.toMatchObject({ code: "REFUND_ORDER_PROJECTION_CONFLICT" });
    expect(tx.observed).toHaveBeenCalledTimes(1);
  });
  it.each([
    { status: "paid", fulfillments: ["refunded", "shipped"], expected: "shipped" },
    { status: "processing", fulfillments: ["refunded", "completed"], expected: "completed" },
    { status: "processing", fulfillments: ["refunded", "paid"], expected: "paid" },
  ])("rolls up only the remaining fulfillment work after a partial refund: %j", async value => {
    const tx = transaction([[money({ ...value, full_refund: false })]]);
    await projectSuccessfulRefundOrder(tx, "order", "payment");
    expect(tx.observed.mock.calls[1]![1]).toEqual(["order", value.expected, "paid"]);
  });
  it("does not call goods fully refunded just because all stores finished refunding when shipping money remains", async () => {
    const tx = transaction([[money({ full_refund: false })]]);
    await projectSuccessfulRefundOrder(tx, "order", "payment");
    expect(tx.observed.mock.calls[1]![1]).toEqual(["order", "completed", "paid"]);
  });
  it("does not reopen refunded payment from an inconsistent partial snapshot", async () => {
    const tx = transaction([[money({ payment_status: "refunded", status: "refunded", full_refund: false })]]);
    await expect(projectSuccessfulRefundOrder(tx, "order", "payment")).rejects.toMatchObject({ code: "REFUND_ORDER_PROJECTION_CONFLICT" });
    expect(tx.observed).toHaveBeenCalledTimes(1);
  });
  it("propagates database failures for the caller's transaction to roll back", async () => {
    const tx = transaction([[money()]]); tx.observed.mockRejectedValueOnce(Error("synthetic SQL failure"));
    await expect(projectSuccessfulRefundOrder(tx, "order", "payment")).rejects.toThrow("synthetic SQL failure");
  });
});
