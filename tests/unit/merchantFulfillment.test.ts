import { describe, expect, it } from "vitest";

import { nextMerchantFulfillmentAction, parseMerchantShippingCsv } from "../../src/app/domain/merchantFulfillment";
import type { ApiOrderFulfillment } from "../../src/app/services/api";

function order(id: string, orderNo: string, stage: ApiOrderFulfillment["production_stage"]): ApiOrderFulfillment {
  return {
    id,
    order_id:`order-${id}`,
    store_id:"store-1",
    store_name:"IDO LAB",
    status:stage === "awaiting_materials" ? "paid" : "processing",
    production_stage:stage,
    subtotal:100,
    merchant_note:"",
    consumer_note:"",
    cancelled_at:null,
    completed_at:null,
    created_at:"2026-07-29T00:00:00.000Z",
    materials_ready_at:null,
    processing_at:null,
    production_started_at:null,
    quality_check_started_at:null,
    ready_to_ship_at:null,
    refunded_at:null,
    shipped_at:null,
    status_updated_by:null,
    tracking_carrier:null,
    tracking_no:null,
    updated_at:"2026-07-29T00:00:00.000Z",
    orders:{ id:`order-${id}`, order_no:orderNo, user_id:"buyer-1", payment_status:"paid", created_at:"2026-07-29T00:00:00.000Z" },
  };
}

describe("merchant fulfillment client helpers", () => {
  it("selects the next production action from the detailed stage", () => {
    expect(nextMerchantFulfillmentAction(order("f-1", "OD1", "awaiting_materials"))).toBe("mark_materials_ready");
    expect(nextMerchantFulfillmentAction(order("f-2", "OD2", "quality_check"))).toBe("mark_ready_to_ship");
  });

  it("maps a shipping CSV by friendly order number", () => {
    const parsed = parseMerchantShippingCsv([
      "order_no,tracking_carrier,tracking_no",
      'OD1001,"顺丰速运",SF123456789',
    ].join("\n"), [order("f-1", "OD1001", "ready_to_ship")]);

    expect(parsed.issues).toEqual([]);
    expect(parsed.items).toEqual([{ fulfillment_id:"f-1", tracking_carrier:"顺丰速运", tracking_no:"SF123456789" }]);
  });

  it("reports invalid rows while retaining valid shipping rows", () => {
    const parsed = parseMerchantShippingCsv([
      "order_no,tracking_carrier,tracking_no",
      "OD1001,顺丰速运,SF123456789",
      "UNKNOWN,圆通,YT123456",
    ].join("\n"), [order("f-1", "OD1001", "ready_to_ship")]);

    expect(parsed.items).toHaveLength(1);
    expect(parsed.issues).toHaveLength(1);
  });
});
