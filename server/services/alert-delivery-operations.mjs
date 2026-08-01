import { AI_WORKER_DEPLOYMENT_SCOPE,configured } from "../config.mjs";
import { supabaseRpc } from "../repositories/data.mjs";
import {
  decodePlatformQueueCursor,
  encodePlatformQueueCursor,
  normalizePlatformQueuePageSize,
} from "./platform-queue-pagination.mjs";
import { resolveAlertDeliveryAdapter } from "./alert-delivery-adapters.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,79}$/u;
const PROVIDER_CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,62}$/u;
const STATUS_SCOPES = new Set(["active","dead_letter","delivered","all"]);
const SCHEMA_ERROR_CODES = new Set(["42P01","42703","42883","PGRST202","PGRST204","PGRST205"]);

function httpError(message,statusCode,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function requiredUuid(value,label) {
  const normalized=String(value || "").trim();
  if (!UUID_PATTERN.test(normalized)) {
    throw httpError(`${label}不正确`,400,"ALERT_DELIVERY_JOB_ID_INVALID");
  }
  return normalized;
}

function requiredDate(value,label) {
  const date=new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) {
    throw httpError(`${label}不正确`,400,"ALERT_DELIVERY_VERSION_INVALID");
  }
  return date.toISOString();
}

function nullableDate(value) {
  if (!value) return null;
  const date=new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function boundedNumber(value,fallback=0) {
  const number=Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function normalizeAlertDeliveryStatusScope(value) {
  const scope=String(value || "active").trim().toLowerCase();
  if (!STATUS_SCOPES.has(scope)) {
    throw httpError("告警外送队列范围不正确",400,"ALERT_DELIVERY_STATUS_SCOPE_INVALID");
  }
  return scope;
}

export function publicAlertDeliveryJob(row) {
  const id=String(row?.job_id || row?.jobId || row?.id || "");
  const status=String(row?.status || "queued");
  const providerCode=String(row?.provider_code || row?.providerCode || "") || null;
  const lastErrorCode=String(row?.last_error_code || row?.lastErrorCode || "") || null;
  return {
    id,
    alertCode:String(row?.alert_code || row?.alertCode || "unknown"),
    severity:String(row?.severity || "warning") === "critical" ? "critical" : "warning",
    alertState:String(row?.alert_state || row?.alertState || row?.state || "open") === "recovered" ? "recovered" : "open",
    status:["queued","processing","delivered","dead_letter"].includes(status) ? status : "queued",
    providerCode:providerCode && PROVIDER_CODE_PATTERN.test(providerCode) ? providerCode : null,
    attemptCount:Math.max(0,Math.min(12,Math.trunc(boundedNumber(row?.attempt_count ?? row?.attemptCount)))),
    maxAttempts:Math.max(1,Math.min(12,Math.trunc(boundedNumber(row?.max_attempts ?? row?.maxAttempts,5)))),
    availableAt:nullableDate(row?.available_at ?? row?.availableAt),
    leaseExpiresAt:nullableDate(row?.lease_expires_at ?? row?.leaseExpiresAt),
    lastErrorCode:lastErrorCode && ERROR_CODE_PATTERN.test(lastErrorCode) ? lastErrorCode : null,
    actualValue:boundedNumber(row?.actual_value ?? row?.actualValue),
    targetValue:boundedNumber(row?.target_value ?? row?.targetValue),
    unit:String(row?.unit || "count"),
    observedAt:nullableDate(row?.observed_at ?? row?.observedAt),
    deliveredAt:nullableDate(row?.delivered_at ?? row?.deliveredAt),
    deadLetteredAt:nullableDate(row?.dead_lettered_at ?? row?.deadLetteredAt),
    createdAt:nullableDate(row?.created_at ?? row?.createdAt),
    updatedAt:nullableDate(row?.updated_at ?? row?.updatedAt),
  };
}

export function publicAlertDeliveryAttempt(row) {
  const errorCode=String(row?.error_code || row?.errorCode || "") || null;
  const outcome=String(row?.outcome || "retry");
  return {
    id:String(row?.attempt_id || row?.attemptId || row?.id || ""),
    attemptNumber:Math.max(1,Math.min(12,Math.trunc(boundedNumber(row?.attempt_number ?? row?.attemptNumber,1)))),
    providerCode:String(row?.provider_code || row?.providerCode || "unknown"),
    outcome:["retry","delivered","dead_letter"].includes(outcome) ? outcome : "retry",
    errorCode:errorCode && ERROR_CODE_PATTERN.test(errorCode) ? errorCode : null,
    hasDeliveryReference:Boolean(row?.has_delivery_reference ?? row?.hasDeliveryReference),
    attemptedAt:nullableDate(row?.attempted_at ?? row?.attemptedAt),
  };
}

export function publicAlertDeliveryAdapterState(
  resolved=resolveAlertDeliveryAdapter(),
) {
  const providerCode=PROVIDER_CODE_PATTERN.test(String(resolved?.providerCode || ""))
    && resolved.providerCode !== "not-configured"
    ? resolved.providerCode
    : null;
  const adapterAvailable=resolved?.adapterAvailable === true;
  const configuredAdapter=resolved?.configured === true;
  return {
    providerCode,
    adapterAvailable,
    configured:configuredAdapter,
    ready:adapterAvailable && configuredAdapter && Boolean(resolved?.adapter),
    message:String(resolved?.message || "外部告警供应商适配器尚未配置。"),
  };
}

function emptyOverview() {
  return {
    checkedAt:new Date().toISOString(),
    queuedCount:0,
    retryWaitCount:0,
    processingCount:0,
    expiredLeaseCount:0,
    deadLetterCount:0,
    delivered24hCount:0,
    oldestQueuedAt:null,
    oldestQueuedSeconds:0,
    lastDeliveredAt:null,
  };
}

function normalizeOverview(value) {
  const source=value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
  return {
    checkedAt:nullableDate(source.checkedAt) || new Date().toISOString(),
    queuedCount:Math.max(0,Math.trunc(boundedNumber(source.queuedCount))),
    retryWaitCount:Math.max(0,Math.trunc(boundedNumber(source.retryWaitCount))),
    processingCount:Math.max(0,Math.trunc(boundedNumber(source.processingCount))),
    expiredLeaseCount:Math.max(0,Math.trunc(boundedNumber(source.expiredLeaseCount))),
    deadLetterCount:Math.max(0,Math.trunc(boundedNumber(source.deadLetterCount))),
    delivered24hCount:Math.max(0,Math.trunc(boundedNumber(source.delivered24hCount))),
    oldestQueuedAt:nullableDate(source.oldestQueuedAt),
    oldestQueuedSeconds:Math.max(0,Math.trunc(boundedNumber(source.oldestQueuedSeconds))),
    lastDeliveredAt:nullableDate(source.lastDeliveredAt),
  };
}

function schemaUnavailable(error) {
  return SCHEMA_ERROR_CODES.has(String(error?.code || ""));
}

function operationsError(error) {
  if (schemaUnavailable(error)) {
    return httpError(
      "告警外送运维读模型正在升级，请稍后重试",
      503,
      "ALERT_DELIVERY_OPERATIONS_SCHEMA_UNAVAILABLE",
    );
  }
  return error;
}

export async function loadAlertDeliveryOperationsPage({
  statusScope="active",
  cursorValue=null,
  limitValue=null,
}={}) {
  const status=normalizeAlertDeliveryStatusScope(statusScope);
  const limit=normalizePlatformQueuePageSize(limitValue);
  const cursorScope=`alert-delivery:${AI_WORKER_DEPLOYMENT_SCOPE}:${status}`;
  const cursor=decodePlatformQueueCursor(cursorValue,cursorScope);
  if (!configured.database) {
    return { overview:emptyOverview(),items:[],has_more:false,next_cursor:null };
  }
  try {
    const [overview,rows]=await Promise.all([
      supabaseRpc("get_platform_alert_delivery_overview_v1",{
        p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      }),
      supabaseRpc("list_platform_alert_delivery_jobs_v1",{
        p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
        p_status_scope:status,
        p_before_at:cursor?.at || null,
        p_before_id:cursor?.id || null,
        p_limit:limit + 1,
      }),
    ]);
    const items=(rows || []).slice(0,limit).map(publicAlertDeliveryJob);
    const hasMore=(rows || []).length > limit;
    const last=hasMore ? items.at(-1) : null;
    return {
      overview:normalizeOverview(overview),
      items,
      has_more:hasMore,
      next_cursor:last?.updatedAt ? encodePlatformQueueCursor({
        scope:cursorScope,at:last.updatedAt,id:last.id,
      }) : null,
    };
  } catch (error) {
    throw operationsError(error);
  }
}

export async function loadAlertDeliveryJobDetail(
  jobId,
  { cursorValue=null,limitValue=null }={},
) {
  const id=requiredUuid(jobId,"告警外送任务");
  const limit=normalizePlatformQueuePageSize(limitValue);
  const cursorScope=`alert-delivery-attempts:${id}`;
  const cursor=decodePlatformQueueCursor(cursorValue,cursorScope);
  if (!configured.database) return null;
  try {
    const [jobRows,attemptRows]=await Promise.all([
      supabaseRpc("get_platform_alert_delivery_job_v1",{
        p_job_id:id,p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      }),
      supabaseRpc("list_platform_alert_delivery_attempts_v1",{
        p_job_id:id,
        p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
        p_before_at:cursor?.at || null,
        p_before_id:cursor?.id ? Number(cursor.id) : null,
        p_limit:limit + 1,
      }),
    ]);
    if (!jobRows?.[0]) return null;
    const attempts=(attemptRows || []).slice(0,limit).map(publicAlertDeliveryAttempt);
    const hasMore=(attemptRows || []).length > limit;
    const last=hasMore ? attempts.at(-1) : null;
    return {
      job:publicAlertDeliveryJob(jobRows[0]),
      attempts:{
        items:attempts,
        has_more:hasMore,
        next_cursor:last?.attemptedAt ? encodePlatformQueueCursor({
          scope:cursorScope,at:last.attemptedAt,id:last.id,
        }) : null,
      },
    };
  } catch (error) {
    throw operationsError(error);
  }
}

export function normalizeAlertDeliveryRequeueInput(body) {
  const reason=String(body?.reason || "").trim();
  const idempotencyKey=String(body?.idempotency_key || "").trim();
  if (reason.length < 4 || reason.length > 500) {
    throw httpError(
      "请填写 4 到 500 个字符的重排原因",
      400,
      "ALERT_DELIVERY_REQUEUE_REASON_INVALID",
    );
  }
  if (!UUID_PATTERN.test(idempotencyKey)) {
    throw httpError(
      "告警外送重排幂等键不正确",
      400,
      "ALERT_DELIVERY_REQUEUE_IDEMPOTENCY_INVALID",
    );
  }
  return {
    reason,
    idempotencyKey,
    expectedUpdatedAt:requiredDate(body?.expected_updated_at,"任务版本"),
  };
}

function requeueError(error) {
  const code=String(error?.message || error?.code || "");
  if (code.includes("ALERT_DELIVERY_STATE_CONFLICT")) {
    return httpError("任务状态已经变化，请刷新后重新确认",409,"ALERT_DELIVERY_STATE_CONFLICT");
  }
  if (code.includes("ALERT_DELIVERY_PROVIDER_CONFLICT")) {
    return httpError("任务供应商已变化，不能跨供应商重排",409,"ALERT_DELIVERY_PROVIDER_CONFLICT");
  }
  if (code.includes("ALERT_DELIVERY_ATTEMPT_LIMIT_REACHED")) {
    return httpError("任务已经达到安全尝试上限，不能继续重排",409,"ALERT_DELIVERY_ATTEMPT_LIMIT_REACHED");
  }
  if (code.includes("ALERT_DELIVERY_IDEMPOTENCY_CONFLICT")) {
    return httpError("相同幂等键已经用于其他操作",409,"ALERT_DELIVERY_IDEMPOTENCY_CONFLICT");
  }
  return operationsError(error);
}

export async function requeueAlertDeliveryJob(
  jobId,
  body,
  actorId,
  { adapterState=resolveAlertDeliveryAdapter() }={},
) {
  const id=requiredUuid(jobId,"告警外送任务");
  const actor=requiredUuid(actorId,"平台管理员");
  const input=normalizeAlertDeliveryRequeueInput(body);
  const adapter=publicAlertDeliveryAdapterState(adapterState);
  if (!adapter.ready || !adapter.providerCode) {
    throw httpError(
      "外部告警供应商尚未就绪，已阻止重排",
      503,
      "ALERT_DELIVERY_ADAPTER_NOT_READY",
    );
  }
  const detail=await loadAlertDeliveryJobDetail(id,{ limitValue:1 });
  if (!detail) {
    throw httpError("告警外送任务不存在",404,"ALERT_DELIVERY_JOB_NOT_FOUND");
  }
  if (detail.job.providerCode !== adapter.providerCode) {
    throw httpError(
      "当前适配器与任务供应商不一致，已阻止跨供应商重排",
      409,
      "ALERT_DELIVERY_PROVIDER_NOT_ACTIVE",
    );
  }
  try {
    return await supabaseRpc("requeue_platform_alert_delivery_job_v1",{
      p_job_id:id,
      p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      p_expected_provider_code:detail.job.providerCode,
      p_expected_updated_at:input.expectedUpdatedAt,
      p_actor_id:actor,
      p_reason:input.reason,
      p_source_event_key:`alert-delivery-requeue:${input.idempotencyKey}`,
    });
  } catch (error) {
    throw requeueError(error);
  }
}
