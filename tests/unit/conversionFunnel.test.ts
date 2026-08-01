import { afterEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({ apiRequest:vi.fn() }));
vi.mock("../../src/app/services/api/client", () => apiMocks);

import {
  conversionFunnelConsentSnapshot,
  conversionFunnelQueueForTests,
  flushConversionFunnel,
  recordConversionEvent,
  resetConversionFunnelForTests,
  setConversionFunnelConsent,
  type ClientConversionEvent,
} from "../../src/app/services/conversionFunnel";

afterEach(() => {
  resetConversionFunnelForTests();
  apiMocks.apiRequest.mockReset();
});

describe("privacy-minimized conversion funnel client", () => {
  it("defaults to disabled and discards events without consent", () => {
    recordConversionEvent({
      name:"creation_started",
      route_group:"product_detail",
      source_group:"product_detail",
    });
    expect(conversionFunnelConsentSnapshot()).toBe(false);
    expect(conversionFunnelQueueForTests()).toEqual([]);
  });

  it("keeps only the fixed public projection and bounds impression counts", () => {
    setConversionFunnelConsent(true);
    recordConversionEvent({
      name:"template_impression",
      route_group:"market",
      source_group:"catalog",
      quantity:500,
      user_id:"private-user",
      product_id:"private-product",
      prompt:"private prompt",
    } as ClientConversionEvent);

    expect(conversionFunnelQueueForTests()).toEqual([{
      name:"template_impression",
      route_group:"market",
      source_group:"catalog",
      quantity:50,
    }]);
    expect(JSON.stringify(conversionFunnelQueueForTests())).not.toContain("private");
  });

  it("clears pending data immediately when consent is withdrawn", () => {
    setConversionFunnelConsent(true);
    recordConversionEvent({
      name:"checkout_started",
      route_group:"checkout",
      source_group:"checkout",
    });
    setConversionFunnelConsent(false);
    expect(conversionFunnelQueueForTests()).toEqual([]);
  });

  it("posts an authenticated API batch without adding identifiers", async () => {
    apiMocks.apiRequest.mockResolvedValue({ accepted:1 });
    setConversionFunnelConsent(true);
    recordConversionEvent({
      name:"cart_item_added",
      route_group:"product_detail",
      source_group:"product_detail",
    });
    await flushConversionFunnel();

    expect(apiMocks.apiRequest).toHaveBeenCalledWith("/api/telemetry/funnel", {
      method:"POST",
      body:JSON.stringify({
        schema_version:1,
        events:[{
          name:"cart_item_added",
          route_group:"product_detail",
          source_group:"product_detail",
          quantity:1,
        }],
      }),
    });
  });
});
