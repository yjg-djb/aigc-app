import { afterEach, describe, expect, it } from "vitest";

import {
  apiSurface,
  clientRouteGroup,
  configureClientTelemetry,
  recordApiMetric,
  recordClientMetric,
  resetClientTelemetryForTests,
  telemetryQueueForTests,
  type ClientTelemetryEvent,
} from "../../src/app/services/telemetry";

afterEach(() => {
  resetClientTelemetryForTests();
});

describe("client telemetry", () => {
  it("reduces routes and APIs to fixed non-identifying groups", () => {
    expect(clientRouteGroup({ pathname:"/",search:"?tab=market&view=product&id=private-id" } as Location))
      .toBe("product_detail");
    expect(clientRouteGroup({ pathname:"/",search:"?tab=market&view=merchant&section=orders" } as Location))
      .toBe("merchant");
    expect(apiSurface("/api/orders/private-order-id?token=secret")).toBe("orders");
    expect(apiSurface("/api/admin/operations/experience")).toBe("platform");
  });

  it("queues only the public metric projection and classifies API outcomes", () => {
    configureClientTelemetry({ enabled:true,endpoint:"/api/telemetry/client",flushIntervalMs:60000 });
    recordClientMetric({
      name:"lcp",
      route_group:"home",
      value:1234.5678,
      message:"private runtime detail",
      user_id:"private-user",
    } as ClientTelemetryEvent);
    recordApiMetric("/api/after-sales/private-id", 420, 503);

    expect(telemetryQueueForTests()).toEqual([
      { name:"lcp",route_group:"home",value:1234.568 },
      {
        name:"api_latency",
        route_group:"home",
        value:420,
        api_surface:"after_sales",
        outcome:"server_error",
      },
    ]);
    expect(JSON.stringify(telemetryQueueForTests())).not.toContain("private");
  });

  it("does nothing when telemetry is disabled for explicit demos", () => {
    configureClientTelemetry({ enabled:false,endpoint:"/api/telemetry/client" });
    recordApiMetric("/api/catalog", 120, 200);
    expect(telemetryQueueForTests()).toEqual([]);
  });
});
