import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  alertDeliveryReferenceSha256,
  createAlertDeliveryPayload,
  evaluateSloAlertTransitionsForDelivery,
  processClaimedAlertDelivery,
  processNextAlertDelivery,
} from "../../server/services/alert-delivery.mjs";
import {
  resolveAlertDeliveryAdapter,
  SUPPORTED_ALERT_DELIVERY_PROVIDERS,
} from "../../server/services/alert-delivery-adapters.mjs";

const workerId = "00000000-0000-4000-8000-000000000001";
const jobId = "00000000-0000-4000-8000-000000000002";
const eventId = "00000000-0000-4000-8000-000000000003";

function claimedJob(overrides = {}) {
  return {
    job_id:jobId,
    alert_event_id:eventId,
    delivery_key:"production:api_error_rate:open:critical:123456",
    deployment_scope:"production",
    provider_code:"test-provider",
    attempt_count:1,
    max_attempts:5,
    release_sha:"a".repeat(40),
    alert_code:"api_error_rate",
    severity:"critical",
    state:"open",
    actual_value:12.5,
    target_value:5,
    unit:"percent",
    observed_at:"2026-08-01T02:30:00.000Z",
    ...overrides,
  };
}

function adapter(deliver) {
  return { providerCode:"test-provider",deliver };
}

describe("external alert delivery boundary", () => {
  it("builds a versioned privacy-minimized payload from an allowlist", () => {
    const payload = createAlertDeliveryPayload(claimedJob({
      user_id:"private-user",
      target_url:"https://private.example/hook",
      error_message:"provider secret response",
      prompt:"private prompt",
    }));

    expect(payload).toEqual({
      schemaVersion:1,
      eventId,
      deliveryKey:"production:api_error_rate:open:critical:123456",
      environment:"production",
      releaseSha:"a".repeat(40),
      occurredAt:"2026-08-01T02:30:00.000Z",
      alert:{
        code:"api_error_rate",
        severity:"critical",
        state:"open",
        actualValue:12.5,
        targetValue:5,
        unit:"percent",
      },
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toMatch(/private-user|private\.example|secret response|private prompt/u);
  });

  it("hashes the provider reference and completes an owned lease", async () => {
    const complete = vi.fn().mockResolvedValue({ status:"delivered" });
    const fail = vi.fn();
    const deliver = vi.fn().mockResolvedValue({ reference:"provider-message-123" });

    const result = await processClaimedAlertDelivery(claimedJob(), {
      workerId,
      adapter:adapter(deliver),
      store:{ complete,fail },
      timeoutMs:100,
    });

    expect(result).toMatchObject({
      jobId,
      alertCode:"api_error_rate",
      attemptCount:1,
      status:"delivered",
    });
    expect(deliver).toHaveBeenCalledWith(
      expect.objectContaining({ eventId,environment:"production" }),
      expect.objectContaining({
        idempotencyKey:"production:api_error_rate:open:critical:123456",
        attemptNumber:1,
      }),
    );
    expect(complete).toHaveBeenCalledWith({
      jobId,
      workerId,
      providerCode:"test-provider",
      referenceSha256:createHash("sha256")
        .update("provider-message-123")
        .digest("hex"),
    });
    expect(fail).not.toHaveBeenCalled();
    expect(JSON.stringify(complete.mock.calls)).not.toContain("provider-message-123");
  });

  it("stores only a stable retryable error code after provider failure", async () => {
    const providerError = Object.assign(new Error("private upstream body"), {
      code:"PROVIDER_RATE_LIMITED",
      retryable:true,
    });
    const fail = vi.fn().mockResolvedValue({ status:"retry_wait" });

    const result = await processClaimedAlertDelivery(claimedJob(), {
      workerId,
      adapter:adapter(vi.fn().mockRejectedValue(providerError)),
      store:{ complete:vi.fn(),fail },
      timeoutMs:100,
    });

    expect(result).toMatchObject({
      status:"retry_wait",
      errorCode:"PROVIDER_RATE_LIMITED",
    });
    expect(fail).toHaveBeenCalledWith({
      jobId,
      workerId,
      providerCode:"test-provider",
      errorCode:"PROVIDER_RATE_LIMITED",
      retryable:true,
    });
    expect(JSON.stringify(fail.mock.calls)).not.toContain("private upstream body");
  });

  it("converts unknown non-retryable failures to a dead-letter-safe code", async () => {
    const fail = vi.fn().mockResolvedValue({ status:"dead_letter" });
    const result = await processClaimedAlertDelivery(claimedJob(), {
      workerId,
      adapter:adapter(vi.fn().mockRejectedValue(new Error("raw failure"))),
      store:{ complete:vi.fn(),fail },
      timeoutMs:100,
    });

    expect(result).toMatchObject({
      status:"dead_letter",
      errorCode:"ALERT_DELIVERY_FAILED",
    });
    expect(fail).toHaveBeenCalledWith(expect.objectContaining({
      errorCode:"ALERT_DELIVERY_FAILED",
      retryable:false,
    }));
  });

  it("treats timeouts as retryable without leaking late adapter state", async () => {
    const fail = vi.fn().mockResolvedValue({ status:"retry_wait" });
    const result = await processClaimedAlertDelivery(claimedJob(), {
      workerId,
      adapter:adapter(() => new Promise(() => {})),
      store:{ complete:vi.fn(),fail },
      timeoutMs:5,
    });

    expect(result).toMatchObject({
      status:"retry_wait",
      errorCode:"ALERT_DELIVERY_TIMEOUT",
    });
    expect(fail).toHaveBeenCalledWith(expect.objectContaining({
      retryable:true,
    }));
  });

  it("leaves an uncertain provider success for lease recovery when completion fails", async () => {
    const fail = vi.fn();
    await expect(processClaimedAlertDelivery(claimedJob(), {
      workerId,
      adapter:adapter(vi.fn().mockResolvedValue({ reference:"accepted-1" })),
      store:{
        complete:vi.fn().mockRejectedValue(new Error("database unavailable")),
        fail,
      },
      timeoutMs:100,
    })).rejects.toMatchObject({
      message:"database unavailable",
      alertDeliveryJobId:jobId,
    });
    expect(fail).not.toHaveBeenCalled();
  });

  it("does not claim work until a reviewed provider adapter is configured", async () => {
    const claim = vi.fn();
    const state = resolveAlertDeliveryAdapter({
      ALERT_DELIVERY_PROVIDER:"pagerduty",
    });
    expect(SUPPORTED_ALERT_DELIVERY_PROVIDERS).toEqual([]);
    expect(state).toMatchObject({
      providerCode:"pagerduty",
      adapterAvailable:false,
      configured:false,
      adapter:null,
    });
    await expect(processNextAlertDelivery({
      workerId,
      adapterState:state,
      store:{ claim },
      databaseConfigured:true,
    })).resolves.toBeNull();
    expect(claim).not.toHaveBeenCalled();
  });

  it("claims with bounded lease/rate settings and dispatches one job", async () => {
    const store = {
      claim:vi.fn().mockResolvedValue([claimedJob()]),
      complete:vi.fn().mockResolvedValue({ status:"delivered" }),
      fail:vi.fn(),
    };
    const result = await processNextAlertDelivery({
      workerId,
      adapterState:{
        providerCode:"test-provider",
        configured:true,
        adapter:adapter(vi.fn().mockResolvedValue({ reference:"delivered-1" })),
      },
      store,
      databaseConfigured:true,
      leaseMs:120000,
      rateLimitPerMinute:25,
      timeoutMs:100,
    });

    expect(store.claim).toHaveBeenCalledWith({
      workerId,
      providerCode:"test-provider",
      leaseSeconds:120,
      rateLimitPerMinute:25,
    });
    expect(result).toMatchObject({ status:"delivered" });
  });

  it("evaluates SLO transitions independently from admin page reads", async () => {
    const snapshot = { slo:{ status:"critical" } };
    const loadSnapshot = vi.fn().mockResolvedValue(snapshot);
    const persistTransitions = vi.fn().mockResolvedValue(2);

    await expect(evaluateSloAlertTransitionsForDelivery({
      databaseConfigured:true,
      loadSnapshot,
      persistTransitions,
      now:Date.parse("2026-08-01T02:30:00.000Z"),
    })).resolves.toEqual({
      evaluated:true,
      transitionCount:2,
      status:"critical",
    });
    expect(persistTransitions).toHaveBeenCalledWith(
      snapshot,
      Date.parse("2026-08-01T02:30:00.000Z"),
    );
    await expect(evaluateSloAlertTransitionsForDelivery({
      databaseConfigured:false,
      loadSnapshot,
      persistTransitions,
    })).resolves.toEqual({
      evaluated:false,
      transitionCount:0,
      status:"database_unavailable",
    });
  });

  it("rejects raw or missing provider delivery references", () => {
    expect(alertDeliveryReferenceSha256("provider-reference")).toMatch(
      /^[0-9a-f]{64}$/u,
    );
    expect(() => alertDeliveryReferenceSha256("")).toThrow(
      "供应商投递响应缺少安全引用",
    );
  });
});
