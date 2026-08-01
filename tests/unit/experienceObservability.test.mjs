import { beforeEach, describe, expect, it } from "vitest";

import {
  experienceMetricRating,
  getExperienceObservabilitySnapshot,
  getExperienceObservabilitySnapshotFromRollup,
  normalizeClientTelemetryBatch,
  recordClientTelemetryBatch,
  resetExperienceObservabilityForTests,
} from "../../server/services/experience-observability.mjs";

function event(name, value, extras = {}) {
  return {
    name,
    route_group:"create",
    value,
    ...extras,
  };
}

beforeEach(() => {
  resetExperienceObservabilityForTests();
});

describe("experience observability", () => {
  it("accepts only bounded enumerations and drops private client fields", () => {
    const normalized = normalizeClientTelemetryBatch({
      schema_version:1,
      account_id:"must-not-survive",
      raw_url:"/orders/private-order-id",
      events:[{
        ...event("lcp", 1820),
        error_message:"private prompt and address",
        asset_url:"https://private.example.test/image.png",
      }],
    });

    expect(normalized).toEqual({
      schema_version:1,
      events:[{
        name:"lcp",
        route_group:"create",
        value:1820,
        rating:"good",
      }],
    });
    expect(JSON.stringify(normalized)).not.toContain("private");
  });

  it("rejects unknown metrics, raw route values, and oversized batches", () => {
    expect(() => normalizeClientTelemetryBatch({
      schema_version:1,
      events:[event("prompt_text", 1)],
    })).toThrow("名称或页面类别无效");
    expect(() => normalizeClientTelemetryBatch({
      schema_version:1,
      events:[event("lcp", 1, { route_group:"/orders/private-id" })],
    })).toThrow("名称或页面类别无效");
    expect(() => normalizeClientTelemetryBatch({
      schema_version:1,
      events:Array.from({ length:21 }, () => event("lcp", 1)),
    })).toThrow("1–20 条");
  });

  it("aggregates a short rolling window without retaining user-level events", () => {
    const now = Date.parse("2026-07-31T08:00:00.000Z");
    const batch = normalizeClientTelemetryBatch({
      schema_version:1,
      events:[
        event("lcp", 1800),
        event("lcp", 3200),
        event("cls", 0.05),
        event("interaction_latency", 170),
        event("api_latency", 240, { api_surface:"ai",outcome:"success" }),
        event("api_latency", 3100, { api_surface:"ai",outcome:"server_error" }),
        event("frontend_error", 1),
      ],
    });
    recordClientTelemetryBatch(batch, now);

    const snapshot = getExperienceObservabilitySnapshot(now);
    expect(snapshot).toMatchObject({
      status:"attention",
      sampleCount:7,
      api:{ requests:2,errors:1,errorRate:50,serverErrors:1 },
      frontend:{ errors:1,unhandledRejections:0,resourceErrors:0 },
      privacy:{
        accountIdentifiers:false,
        rawUrls:false,
        errorMessages:false,
        promptsOrAssets:false,
      },
    });
    expect(snapshot.vitals.lcp.p75).toBe(3200);
    expect(snapshot.issues).toContain("lcp_p75_high");
    expect(snapshot.issues).toContain("frontend_runtime_errors");
    expect(snapshot.routes).toEqual([{ routeGroup:"create",count:7,poorCount:2 }]);

    expect(getExperienceObservabilitySnapshot(now + 16 * 60 * 1000)).toMatchObject({
      status:"insufficient_data",
      sampleCount:0,
    });
  });

  it("uses published performance thresholds consistently", () => {
    expect(experienceMetricRating("lcp", 2500)).toBe("good");
    expect(experienceMetricRating("lcp", 2501)).toBe("needs_improvement");
    expect(experienceMetricRating("cls", 0.251)).toBe("poor");
    expect(experienceMetricRating("frontend_error", 1)).toBe("poor");
  });

  it("builds a database-backed cross-domain SLO snapshot without private fields", () => {
    const snapshot = getExperienceObservabilitySnapshotFromRollup({
      checkedAt:"2026-07-31T08:00:00.000Z",
      windowMinutes:15,
      deploymentScope:"staging",
      sampleCount:64,
      metrics:{
        lcp:{sampleCount:16,p75:2200,p95:3400,good:12,needsImprovement:4,poor:0},
        interaction_latency:{sampleCount:16,p75:180,p95:260,good:14,needsImprovement:2,poor:0},
        api_latency:{sampleCount:24,p75:480,p95:2800,good:20,needsImprovement:3,poor:1},
      },
      api:{requests:24,errors:2,errorRate:8.3,networkErrors:1,serverErrors:1},
      frontend:{errors:0,unhandledRejections:0,resourceErrors:1},
      routes:[{routeGroup:"checkout",count:24,poorCount:1}],
      operational:{
        workers:{freshCount:1,staleCount:0},
        aiQueue:{queuedCount:12,oldestQueuedSeconds:420},
        creditReservations:{reservedCount:4,staleCount:1},
        afterSales:{backlogCount:8,oldestSeconds:12000},
        refunds:{processingCount:2,staleCount:0,failed24h:0},
        catalogTasks:{activeCount:3,failed24h:0},
      },
    }, { releaseSha:"release-123",retentionDays:7 });

    expect(snapshot).toMatchObject({
      storage:"database",
      deploymentScope:"staging",
      releaseSha:"release-123",
      retentionDays:7,
      status:"attention",
      slo:{status:"warning",warningCount:4,criticalCount:0,evaluatedCount:12},
    });
    expect(snapshot.slo.objectives).toEqual(expect.arrayContaining([
      expect.objectContaining({code:"api_latency_p95",status:"warning"}),
      expect.objectContaining({code:"api_error_rate",status:"warning"}),
      expect.objectContaining({code:"ai_queue_depth",status:"warning"}),
      expect.objectContaining({code:"credit_reservation_stale",status:"warning"}),
    ]));
    expect(JSON.stringify(snapshot)).not.toMatch(
      /"(account_id|accountId|raw_url|rawUrl|prompt|asset_url|assetUrl)"/,
    );
  });
});
