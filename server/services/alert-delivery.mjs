import { createHash } from "node:crypto";

import {
  AI_WORKER_DEPLOYMENT_SCOPE,
  ALERT_DELIVERY_LEASE_MS,
  ALERT_DELIVERY_RATE_LIMIT_PER_MINUTE,
  ALERT_DELIVERY_TIMEOUT_MS,
  configured,
} from "../config.mjs";
import { supabaseRpc } from "../repositories/data.mjs";
import {
  loadPersistentExperienceSnapshot,
  persistSloAlertTransitions,
} from "./experience-observability-store.mjs";
import {
  resolveAlertDeliveryAdapter,
} from "./alert-delivery-adapters.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SCOPE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/u;
const PROVIDER_PATTERN = /^[a-z0-9][a-z0-9_-]{1,62}$/u;
const ALERT_CODE_PATTERN = /^[a-z0-9][a-z0-9_]{2,79}$/u;
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,79}$/u;
const RELEASE_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/u;
const DELIVERY_KEY_PATTERN = /^[A-Za-z0-9._:-]{12,180}$/u;
const SEVERITIES = new Set(["warning", "critical"]);
const STATES = new Set(["open", "recovered"]);
const UNITS = new Set([
  "count",
  "milliseconds",
  "percent",
  "ratio",
  "seconds",
]);

function deliveryError(message, code, { retryable = false } = {}) {
  return Object.assign(new Error(message), { code,retryable });
}

function finiteNonNegative(value, label) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw deliveryError(
      `${label}格式无效`,
      "ALERT_DELIVERY_PAYLOAD_INVALID",
    );
  }
  return parsed;
}

function positiveInteger(value, label, maximum = 12) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw deliveryError(
      `${label}格式无效`,
      "ALERT_DELIVERY_PAYLOAD_INVALID",
    );
  }
  return parsed;
}

function requiredPattern(value, pattern, label) {
  const normalized = String(value || "").trim();
  if (!pattern.test(normalized)) {
    throw deliveryError(
      `${label}格式无效`,
      "ALERT_DELIVERY_PAYLOAD_INVALID",
    );
  }
  return normalized;
}

function normalizedDate(value, label) {
  const timestamp = Date.parse(String(value || ""));
  if (!Number.isFinite(timestamp)) {
    throw deliveryError(
      `${label}格式无效`,
      "ALERT_DELIVERY_PAYLOAD_INVALID",
    );
  }
  return new Date(timestamp).toISOString();
}

export function createAlertDeliveryPayload(job) {
  const severity = String(job?.severity || "");
  const state = String(job?.state || "");
  const unit = String(job?.unit || "");
  if (!SEVERITIES.has(severity) || !STATES.has(state) || !UNITS.has(unit)) {
    throw deliveryError(
      "告警枚举格式无效",
      "ALERT_DELIVERY_PAYLOAD_INVALID",
    );
  }
  const releaseSha = job?.release_sha === null || job?.release_sha === undefined
    ? null
    : requiredPattern(job.release_sha, RELEASE_PATTERN, "发布版本");
  return {
    schemaVersion:1,
    eventId:requiredPattern(job?.alert_event_id, UUID_PATTERN, "告警事件"),
    deliveryKey:requiredPattern(
      job?.delivery_key,
      DELIVERY_KEY_PATTERN,
      "投递幂等键",
    ),
    environment:requiredPattern(
      job?.deployment_scope,
      SCOPE_PATTERN,
      "部署作用域",
    ),
    releaseSha,
    occurredAt:normalizedDate(job?.observed_at, "告警时间"),
    alert:{
      code:requiredPattern(job?.alert_code, ALERT_CODE_PATTERN, "告警代码"),
      severity,
      state,
      actualValue:finiteNonNegative(job?.actual_value, "告警实际值"),
      targetValue:finiteNonNegative(job?.target_value, "告警目标值"),
      unit,
    },
  };
}

export function alertDeliveryReferenceSha256(reference) {
  const normalized = String(reference || "").trim();
  if (!normalized || normalized.length > 512) {
    throw deliveryError(
      "供应商投递响应缺少安全引用",
      "ALERT_DELIVERY_RESPONSE_INVALID",
      { retryable:true },
    );
  }
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

function safeDeliveryFailure(error) {
  const candidate = String(error?.code || "").trim().toUpperCase();
  return {
    errorCode:ERROR_CODE_PATTERN.test(candidate)
      ? candidate
      : "ALERT_DELIVERY_FAILED",
    retryable:error?.retryable === true,
  };
}

async function deliverWithTimeout(adapter, payload, {
  attemptNumber,
  timeoutMs,
}) {
  const controller = new AbortController();
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      reject(deliveryError(
        "外部告警投递超时",
        "ALERT_DELIVERY_TIMEOUT",
        { retryable:true },
      ));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      Promise.resolve(adapter.deliver(payload, {
        signal:controller.signal,
        idempotencyKey:payload.deliveryKey,
        attemptNumber,
      })),
      timeout,
    ]);
  } finally {
    clearTimeout(timeoutId);
  }
}

const databaseStore = Object.freeze({
  claim:({ workerId,providerCode,leaseSeconds,rateLimitPerMinute }) => (
    supabaseRpc("claim_platform_alert_delivery_jobs_v1", {
      p_worker_id:workerId,
      p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      p_provider_code:providerCode,
      p_lease_seconds:leaseSeconds,
      p_batch_size:1,
      p_rate_limit_per_minute:rateLimitPerMinute,
    })
  ),
  complete:({ jobId,workerId,providerCode,referenceSha256 }) => (
    supabaseRpc("complete_platform_alert_delivery_job_v1", {
      p_job_id:jobId,
      p_worker_id:workerId,
      p_provider_code:providerCode,
      p_delivery_reference_sha256:referenceSha256,
    })
  ),
  fail:({ jobId,workerId,providerCode,errorCode,retryable }) => (
    supabaseRpc("fail_platform_alert_delivery_job_v1", {
      p_job_id:jobId,
      p_worker_id:workerId,
      p_provider_code:providerCode,
      p_error_code:errorCode,
      p_retryable:retryable,
    })
  ),
});

export async function processClaimedAlertDelivery(job, {
  workerId,
  adapter,
  store = databaseStore,
  timeoutMs = ALERT_DELIVERY_TIMEOUT_MS,
} = {}) {
  const jobId = requiredPattern(job?.job_id, UUID_PATTERN, "投递任务");
  const normalizedWorkerId = requiredPattern(workerId, UUID_PATTERN, "Worker");
  const providerCode = requiredPattern(
    job?.provider_code,
    PROVIDER_PATTERN,
    "供应商",
  );
  if (
    !adapter
    || adapter.providerCode !== providerCode
    || typeof adapter.deliver !== "function"
  ) {
    throw Object.assign(deliveryError(
      "告警投递适配器与任务不匹配",
      "ALERT_DELIVERY_ADAPTER_MISMATCH",
    ), { alertDeliveryJobId:jobId });
  }
  const attemptNumber = positiveInteger(job?.attempt_count, "尝试次数");
  const payload = createAlertDeliveryPayload(job);

  let referenceSha256;
  try {
    const result = await deliverWithTimeout(adapter, payload, {
      attemptNumber,
      timeoutMs,
    });
    referenceSha256 = alertDeliveryReferenceSha256(result?.reference);
  } catch (error) {
    const failure = safeDeliveryFailure(error);
    try {
      const result = await store.fail({
        jobId,
        workerId:normalizedWorkerId,
        providerCode,
        ...failure,
      });
      return {
        jobId,
        alertCode:payload.alert.code,
        attemptCount:attemptNumber,
        status:result?.status || (failure.retryable ? "retry_wait" : "dead_letter"),
        errorCode:failure.errorCode,
      };
    } catch (storeError) {
      throw Object.assign(
        storeError instanceof Error
          ? storeError
          : deliveryError(
            "告警投递失败状态无法持久化",
            "ALERT_DELIVERY_STATE_UPDATE_FAILED",
          ),
        { alertDeliveryJobId:jobId },
      );
    }
  }
  try {
    const completion = await store.complete({
      jobId,
      workerId:normalizedWorkerId,
      providerCode,
      referenceSha256,
    });
    return {
      jobId,
      alertCode:payload.alert.code,
      attemptCount:attemptNumber,
      status:completion?.status || "delivered",
    };
  } catch (storeError) {
    // The provider already accepted the request. Leave the lease to expire so
    // the same deliveryKey is retried; never convert an uncertain commit into
    // a non-idempotent second payload or a false dead letter.
    throw Object.assign(
      storeError instanceof Error
        ? storeError
        : deliveryError(
          "告警投递成功状态无法持久化",
          "ALERT_DELIVERY_STATE_UPDATE_FAILED",
        ),
      { alertDeliveryJobId:jobId },
    );
  }
}

export async function processNextAlertDelivery({
  workerId,
  adapterState = resolveAlertDeliveryAdapter(),
  store = databaseStore,
  databaseConfigured = configured.database,
  leaseMs = ALERT_DELIVERY_LEASE_MS,
  rateLimitPerMinute = ALERT_DELIVERY_RATE_LIMIT_PER_MINUTE,
  timeoutMs = ALERT_DELIVERY_TIMEOUT_MS,
} = {}) {
  if (
    !databaseConfigured
    || adapterState?.configured !== true
    || !adapterState?.adapter
  ) {
    return null;
  }
  const providerCode = requiredPattern(
    adapterState.providerCode,
    PROVIDER_PATTERN,
    "供应商",
  );
  const rows = await store.claim({
    workerId,
    providerCode,
    leaseSeconds:Math.max(30, Math.round(leaseMs / 1000)),
    rateLimitPerMinute,
  });
  const job = rows?.[0];
  if (!job) return null;
  return processClaimedAlertDelivery(job, {
    workerId,
    adapter:adapterState.adapter,
    store,
    timeoutMs,
  });
}

export async function evaluateSloAlertTransitionsForDelivery({
  databaseConfigured = configured.database,
  loadSnapshot = loadPersistentExperienceSnapshot,
  persistTransitions = persistSloAlertTransitions,
  now = Date.now(),
} = {}) {
  if (!databaseConfigured) {
    return { evaluated:false,transitionCount:0,status:"database_unavailable" };
  }
  const snapshot = await loadSnapshot();
  if (!snapshot) {
    return { evaluated:false,transitionCount:0,status:"snapshot_unavailable" };
  }
  const transitionCount = await persistTransitions(snapshot, now);
  return {
    evaluated:true,
    transitionCount,
    status:snapshot.slo.status,
  };
}
