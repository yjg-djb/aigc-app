import { describe, expect, it } from "vitest";
import { rollupOrderFulfillments, type OrderStatus } from "../../server/context/commerce.ts";

describe("order fulfillment progress after a sibling refund", () => {
  const cases: { name: string; stores: OrderStatus[]; current: OrderStatus; expected: OrderStatus }[] = [
    { name: "one refunded store does not close the remaining paid goods", stores: ["refunded", "paid"], current: "paid", expected: "paid" },
    { name: "remaining goods can enter processing", stores: ["refunded", "processing"], current: "paid", expected: "processing" },
    { name: "remaining shipped goods are shipped as an order", stores: ["refunded", "shipped"], current: "processing", expected: "shipped" },
    { name: "remaining completed goods finish the order", stores: ["refunded", "completed"], current: "shipped", expected: "completed" },
    { name: "a cancelled sibling also stops blocking remaining goods", stores: ["cancelled", "refunded", "completed"], current: "shipped", expected: "completed" },
    { name: "all closed goods do not prove shipping money was refunded", stores: ["refunded", "refunded"], current: "paid", expected: "completed" },
    { name: "a still-unshipped store prevents shipped order status", stores: ["refunded", "paid", "shipped"], current: "processing", expected: "processing" },
    { name: "completed plus shipped goods wait for final receipt", stores: ["completed", "refunded", "shipped"], current: "processing", expected: "shipped" },
    { name: "full monetary refund cannot be resurrected by stale goods", stores: ["paid", "processing"], current: "refunded", expected: "refunded" },
    { name: "closed order cannot be reopened by stale goods", stores: ["paid", "completed"], current: "cancelled", expected: "cancelled" },
    { name: "missing goods do not fabricate completion", stores: [], current: "paid", expected: "paid" },
    { name: "unpaid data is not promoted to paid", stores: ["pending_payment"], current: "pending_payment", expected: "pending_payment" },
  ];
  it.each(cases)("$name", ({ stores, current, expected }) => {
    expect(rollupOrderFulfillments(stores, current)).toBe(expected);
    expect(rollupOrderFulfillments([...stores].reverse(), current)).toBe(expected);
  });
});
