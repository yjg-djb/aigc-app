import { describe, expect, it } from "vitest";
import {
  buildAiOperationsDashboard,
  evaluateAiOperations,
} from "../../server/services/operations.mjs";

const now = Date.parse("2026-07-25T08:30:00.000Z");

function snapshot(overrides = {}) {
  return {
    checkedAt:new Date(now).toISOString(),
    deploymentScope:"preview",
    workerCount:1,
    freshWorkerCount:1,
    lastHeartbeatAt:new Date(now - 5000).toISOString(),
    queuedCount:0,
    oldestQueuedAt:null,
    activeCount:0,
    failedLastHour:0,
    failedLastDay:0,
    workers:[{
      workerId:"00000000-0000-4000-8000-000000000001",
      deploymentScope:"preview",
      releaseSha:"release-a",
      status:"online",
      heartbeatAt:new Date(now - 5000).toISOString(),
    }],
    ...overrides,
  };
}

describe("AI operations health", () => {
  it("reports a fresh idle worker as healthy", () => {
    const health = evaluateAiOperations(snapshot());

    expect(health.ok).toBe(true);
    expect(health.status).toBe("healthy");
    expect(health.worker.deploymentScope).toBe("preview");
    expect(health.worker.heartbeatAgeMs).toBe(5000);
  });

  it("reports stale heartbeats without exposing worker internals", () => {
    const health = evaluateAiOperations(snapshot({
      freshWorkerCount:0,
      lastHeartbeatAt:new Date(now - 120000).toISOString(),
    }));

    expect(health.ok).toBe(false);
    expect(health.status).toBe("worker_unavailable");
    expect(health.reasons).toContain("worker_heartbeat_stale");
    expect(health).not.toHaveProperty("workers");
  });

  it("reports queue age and recent failure threshold breaches", () => {
    const health = evaluateAiOperations(snapshot({
      queuedCount:10,
      oldestQueuedAt:new Date(now - 10 * 60 * 1000).toISOString(),
      failedLastHour:5,
      failedLastDay:8,
    }));

    expect(health.ok).toBe(false);
    expect(health.status).toBe("queue_backlogged");
    expect(health.reasons).toEqual([
      "queue_backlogged",
      "generation_failures",
    ]);
    expect(health.queue.oldestQueuedAgeMs).toBe(10 * 60 * 1000);
  });

  it("rejects a fresh Worker from a different release", () => {
    const health = evaluateAiOperations(snapshot(), {
      expectedReleaseSha:"release-b",
    });

    expect(health.ok).toBe(false);
    expect(health.status).toBe("worker_release_mismatch");
    expect(health.reasons).toContain("worker_release_mismatch");
    expect(health.worker.releaseCompatible).toBe(false);
  });
});

describe("AI operations dashboard", () => {
  it("aggregates queue, cost, quota and safety without exposing prompts or raw provider errors", () => {
    const job = { id:"job-1",user_id:"user-secret-123",deployment_scope:"development",status:"failed",mode:"live",model:"gpt-image-2",prompt:"private prompt must never leave server",input:{referenceImage:"private://image"},error_message:"OPENAI secret provider timeout",attempt_count:2,created_at:"2026-07-29T08:00:00.000Z",updated_at:"2026-07-29T09:00:00.000Z",completed_at:"2026-07-29T09:00:00.000Z" };
    const dashboard = buildAiOperationsDashboard({
      snapshot:snapshot({ deploymentScope:"development",failedLastHour:1,failedLastDay:1 }),
      jobs:[job,{...job,id:"job-other",deployment_scope:"preview"}],
      admissions:[{id:"admission-1",generation_id:"job-1",user_id:"user-secret-123",deployment_scope:"development",created_at:"2026-07-29T09:30:00.000Z"}],
      costEvents:[{id:"cost-1",generation_id:"job-1",deployment_scope:"development",provider:"openai",model:"gpt-image-2",provider_invoked:true,estimated_cost_micros:12000,currency:"USD",started_at:"2026-07-29T09:00:00.000Z"}],
      safetyEvents:[{id:"safe-1",user_id:"user-secret-123",deployment_scope:"development",request_type:"product_design",stage:"preflight",decision:"review",enforcement_mode:"enforce",policy_version:"v1",categories:["brand_ip"],rule_ids:["brand-reference"],input_fingerprint:"private-fingerprint",created_at:"2026-07-29T09:10:00.000Z"}],
      manualTasks:[{id:"task-1",deployment_scope:"development",task_type:"generation_failure",source_type:"generation_job",source_id:"job-1",generation_id:"job-1",user_id:"user-secret-123",title:"生成失败",priority:"high",status:"open",reason:"等待复核",created_at:"2026-07-29T09:00:00.000Z",updated_at:"2026-07-29T09:00:00.000Z"}],
      operationsEvents:[],
    },new Date("2026-07-29T10:00:00.000Z"));

    expect(dashboard.reliability.failureRate).toBe(100);
    expect(dashboard.cost.todayEstimatedMicros).toBe(12000);
    expect(dashboard.safety.review24h).toBe(1);
    expect(dashboard.manual.open).toBe(1);
    expect(dashboard.queue.jobs).toHaveLength(1);
    expect(dashboard.queue.jobs[0].failureCategory).toBe("timeout");
    const serialized = JSON.stringify(dashboard);
    expect(serialized).not.toContain("private prompt");
    expect(serialized).not.toContain("private://image");
    expect(serialized).not.toContain("OPENAI secret");
    expect(serialized).not.toContain("private-fingerprint");
    expect(serialized).not.toContain("user-secret-123");
  });

  it("uses database aggregates for unbounded operational totals while keeping detail lists capped", () => {
    const dashboard = buildAiOperationsDashboard({
      snapshot:snapshot({ deploymentScope:"development" }),
      aggregate:{ reliability:{completed24h:5000,failed24h:125,cancelled24h:8,failureRate:2.4},quota:{admissionsToday:6200,activeUsers:1400,topConsumers:[{userId:"user-aggregate-secret",count:20}]},cost:{currency:"USD",todayEstimatedMicros:91000000,monthEstimatedMicros:840000000,invokedAttempts:12000,providerBreakdown:[{provider:"openai",model:"gpt-image-2",attempts:12000,estimatedCostMicros:840000000}]},safety:{total24h:7000,review24h:13,blocked24h:22,categories:[{category:"brand_ip",count:18}]} },
      jobs:[],costEvents:[],safetyEvents:[],admissions:[],manualTasks:[],operationsEvents:[],
    },new Date("2026-07-29T10:00:00.000Z"));
    expect(dashboard.reliability.completed24h).toBe(5000);
    expect(dashboard.quota.admissionsToday).toBe(6200);
    expect(dashboard.cost.monthEstimatedMicros).toBe(840000000);
    expect(dashboard.safety.total24h).toBe(7000);
    expect(JSON.stringify(dashboard)).not.toContain("user-aggregate-secret");
  });
});
