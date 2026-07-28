import { describe, expect, it } from "vitest";
import {
  planAdminOrderTransition,
  planStoreFulfillmentTransition,
} from "../../server/context/order-transition-policy.mjs";

const now = "2026-07-28T01:00:00.000Z";

describe("order transition policy", () => {
  it("moves a pending order to paid without claiming payment before confirmation", () => {
    const plan = planAdminOrderTransition(
      { status:"pending_payment", payment_status:"unpaid", admin_note:"" },
      { action:"confirm_payment" },
      "admin-1",
      now,
    );
    expect(plan.patch).toMatchObject({
      status:"paid",
      payment_status:"paid",
      paid_at:now,
      status_updated_by:"admin-1",
    });
  });

  it("rejects invalid order and fulfillment state jumps", () => {
    expect(() => planAdminOrderTransition(
      { status:"pending_payment", payment_status:"unpaid" },
      { action:"start_processing" },
      "admin-1",
      now,
    )).toThrow("不能执行该操作");
    expect(() => planStoreFulfillmentTransition(
      { status:"paid" },
      { action:"ship", tracking_carrier:"SF", tracking_no:"123456" },
      "merchant-1",
      now,
    )).toThrow("订单状态已变化");
  });

  it("requires usable tracking data before shipping", () => {
    expect(() => planAdminOrderTransition(
      { status:"processing", payment_status:"paid" },
      { action:"ship", tracking_carrier:"", tracking_no:"123" },
      "admin-1",
      now,
    )).toThrow("物流公司和有效运单号");
  });
});
