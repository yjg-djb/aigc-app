import { describe, expect, it } from "vitest";

import {
  normalizeClientConversionBatch,
  projectConversionFunnelSnapshot,
} from "../../server/services/conversion-funnel.mjs";

describe("conversion funnel contract", () => {
  it("projects client events to fixed non-identifying fields", () => {
    const normalized = normalizeClientConversionBatch({
      schema_version:1,
      events:[{
        name:"template_impression",
        route_group:"market",
        source_group:"catalog",
        quantity:4,
        user_id:"private-user",
        product_ids:["private-product"],
        raw_url:"https://example.test/private",
      }],
    });
    expect(normalized).toEqual({
      schema_version:1,
      events:[{
        name:"template_impression",
        route_group:"market",
        source_group:"catalog",
        quantity:4,
      }],
    });
    expect(JSON.stringify(normalized)).not.toContain("private");
  });

  it("rejects browser claims for server-confirmed outcomes", () => {
    expect(() => normalizeClientConversionBatch({
      schema_version:1,
      events:[{
        name:"payment_confirmed",
        route_group:"checkout",
        source_group:"checkout",
        quantity:1,
      }],
    })).toThrow("转化事件分类无效");
  });

  it("returns a bounded, fixed admin projection", () => {
    const snapshot = projectConversionFunnelSnapshot({
      checkedAt:"2026-08-01T06:00:00.000Z",
      deploymentScope:"production",
      windowDays:30,
      privateUsers:["user-1"],
      creation:{
        templateImpressions:100,
        creationStarted:20,
        generationSucceeded:15,
        startRatePercent:20,
        generationSuccessRatePercent:75,
      },
      commerce:{
        cartItemsAdded:12,
        checkoutStarted:10,
        ordersCreated:8,
        paymentsConfirmed:6,
        repeatPurchasesConfirmed:2,
        orderRatePercent:80,
        paymentRatePercent:75,
      },
    }, "fallback");
    expect(snapshot).toMatchObject({
      status:"observed",
      deploymentScope:"production",
      privacy:{
        consentRequired:true,
        identifiersStored:false,
        serverEventsVerified:true,
      },
      creation:{ generationSucceeded:15 },
      commerce:{ paymentsConfirmed:6 },
    });
    expect(JSON.stringify(snapshot)).not.toContain("user-1");
  });
});
