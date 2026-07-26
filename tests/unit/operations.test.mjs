import { describe, expect, it } from "vitest";
import {
  evaluateAiOperations,
} from "../../server/services/operations.mjs";

const now = Date.parse("2026-07-25T08:30:00.000Z");

function snapshot(overrides = {}) {
  return {
    checkedAt:new Date(now).toISOString(),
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
