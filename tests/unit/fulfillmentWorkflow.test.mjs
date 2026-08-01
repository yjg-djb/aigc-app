import { describe, expect, it } from "vitest";

import {
  applyLocalFulfillmentTransition,
  fulfillmentTransition,
  preflightFulfillmentBatch,
  rollupOrderFulfillmentStatus,
} from "../../server/services/fulfillment-workflow.mjs";

const base = {
  id:"fulfillment-1",
  order_id:"order-1",
  store_id:"store-1",
  status:"paid",
  production_stage:"awaiting_materials",
  merchant_note:"",
  consumer_note:"",
};

describe("merchant fulfillment workflow", () => {
  it("enforces each production node before shipping", () => {
    expect(fulfillmentTransition(base, "mark_materials_ready")).toMatchObject({ production_stage:"materials_ready" });
    expect(() => fulfillmentTransition({ ...base, status:"processing", production_stage:"in_production" }, "ship", {
      tracking_carrier:"顺丰",
      tracking_no:"SF123456",
    })).toThrow("当前生产节点");
    expect(fulfillmentTransition({ ...base, status:"processing", production_stage:"ready_to_ship" }, "ship", {
      tracking_carrier:"顺丰",
      tracking_no:"SF123456",
    })).toMatchObject({ status:"shipped", production_stage:"shipped" });
  });

  it("keeps consumer and merchant notes in separate fields", () => {
    const updated = applyLocalFulfillmentTransition(base, "mark_materials_ready", {
      consumer_note:"面料已经完成核验",
      internal_note:"供应商批次 A-17",
    }, "merchant-1", "2026-07-29T05:00:00.000Z");

    expect(updated.consumer_note).toBe("面料已经完成核验");
    expect(updated.merchant_note).toBe("供应商批次 A-17");
    expect(updated.materials_ready_at).toBe("2026-07-29T05:00:00.000Z");
  });

  it("preflights every batch item without failing the whole batch", () => {
    const result = preflightFulfillmentBatch({
      action:"mark_materials_ready",
      items:[{ fulfillment_id:"fulfillment-1" }, { fulfillment_id:"fulfillment-2" }],
    }, [base]);

    expect(result).toMatchObject({ total_items:2, eligible_items:1, failed_items:1 });
    expect(result.rows.map(item => item.status)).toEqual(["eligible", "failed"]);
  });

  it("rolls a multi-store parent up from its fulfillment states", () => {
    expect(rollupOrderFulfillmentStatus([{ status:"completed" }, { status:"shipped" }])).toBe("shipped");
    expect(rollupOrderFulfillmentStatus([{ status:"paid" }, { status:"processing" }])).toBe("processing");
  });
});
