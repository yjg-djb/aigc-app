import crypto from "node:crypto";
import {
  AI_COST_CURRENCY,
  AI_DAILY_GENERATION_LIMIT,
  AI_FAILURE_ALERT_COUNT,
  AI_MAX_ACTIVE_GENERATIONS,
  AI_MIN_GENERATION_INTERVAL_MS,
  AI_QUEUE_ALERT_AGE_MS,
  AI_QUEUE_ALERT_DEPTH,
  AI_WORKER_DEPLOYMENT_SCOPE,
  AI_WORKER_RELEASE_SHA,
  AI_WORKER_STALE_MS,
  configured,
} from "../config.mjs";
import {
  readLocalDb,
  supabaseRpc,
  supabaseRequest,
  writeLocalDb,
} from "../repositories/data.mjs";
import { getGenerationBudget } from "./generation-billing.mjs";
import {
  atomicGenerationSafetyPayload,
  persistPreparedGenerationSafety,
  prepareGenerationSafety,
} from "./generation-safety.mjs";

const WORKER_STATUSES = new Set(["online", "degraded", "stopping"]);
const ACTIVE_GENERATION_STATUSES = new Set(["queued", "processing", "cancel_requested"]);
const ACTIVE_MANUAL_TASK_STATUSES = new Set(["open", "in_progress"]);
const DAY_MS = 24 * 60 * 60 * 1000;

function safeDate(value) {
  const timestamp = value ? new Date(value).getTime() : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

function nonNegativeInteger(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function normalizeWorkerHeartbeat(input = {}) {
  const workerId = String(input.workerId || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workerId)) {
    throw new Error("Worker 心跳缺少有效实例 ID");
  }
  const runtimeName = String(input.runtimeName || "ai-worker")
    .trim()
    .slice(0, 100);
  const status = WORKER_STATUSES.has(input.status)
    ? input.status
    : "online";
  const deploymentScope = String(
    input.deploymentScope || AI_WORKER_DEPLOYMENT_SCOPE,
  ).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/u.test(deploymentScope)) {
    throw new Error("Worker 心跳缺少有效部署作用域");
  }
  const startedAt = new Date(input.startedAt || Date.now()).toISOString();
  return {
    worker_id: workerId,
    runtime_name: runtimeName || "ai-worker",
    deployment_scope: deploymentScope,
    release_sha: String(input.releaseSha || AI_WORKER_RELEASE_SHA || "")
      .trim()
      .slice(0, 64) || null,
    status,
    started_at: startedAt,
    heartbeat_at: new Date().toISOString(),
    current_job_id: input.currentJobId || null,
    processed_count: nonNegativeInteger(input.processedCount),
    failed_count: nonNegativeInteger(input.failedCount),
    last_job_at: input.lastJobAt || null,
    last_error_at: input.lastErrorAt || null,
    updated_at: new Date().toISOString(),
  };
}

export function createWorkerRuntimeIdentity(
  runtimeName = "ai-worker",
  deploymentScope = AI_WORKER_DEPLOYMENT_SCOPE,
) {
  return {
    workerId: crypto.randomUUID(),
    runtimeName: String(runtimeName || "ai-worker").trim().slice(0, 100)
      || "ai-worker",
    deploymentScope,
    startedAt: new Date().toISOString(),
  };
}

export async function recordWorkerHeartbeat(input) {
  const heartbeat = normalizeWorkerHeartbeat(input);
  if (configured.database) {
    const rows = await supabaseRequest("ai_worker_heartbeats", {
      method:"POST",
      query:"?on_conflict=worker_id",
      body:heartbeat,
      prefer:"resolution=merge-duplicates,return=representation",
    });
    return rows?.[0] || heartbeat;
  }
  const db = await readLocalDb();
  const index = db.workerHeartbeats.findIndex(
    worker => worker.worker_id === heartbeat.worker_id,
  );
  if (index >= 0) {
    db.workerHeartbeats[index] = {
      ...db.workerHeartbeats[index],
      ...heartbeat,
    };
  } else {
    db.workerHeartbeats.unshift(heartbeat);
  }
  db.workerHeartbeats = db.workerHeartbeats.slice(0, 100);
  await writeLocalDb(db);
  return heartbeat;
}

async function localOperationsSnapshot() {
  const db = await readLocalDb();
  const jobs = (db.generations || []).filter(job => (
    (job.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE)
      === AI_WORKER_DEPLOYMENT_SCOPE
  ));
  const workers = (db.workerHeartbeats || [])
    .map(worker => ({
      workerId: worker.worker_id,
      runtimeName: worker.runtime_name,
      deploymentScope: worker.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE,
      releaseSha: worker.release_sha,
      status: worker.status,
      startedAt: worker.started_at,
      heartbeatAt: worker.heartbeat_at,
      processedCount: nonNegativeInteger(worker.processed_count),
      failedCount: nonNegativeInteger(worker.failed_count),
      lastJobAt: worker.last_job_at,
      lastErrorAt: worker.last_error_at,
    }))
    .filter(worker => worker.deploymentScope === AI_WORKER_DEPLOYMENT_SCOPE)
    .sort((a, b) => String(b.heartbeatAt).localeCompare(String(a.heartbeatAt)));
  const freshAfter = Date.now() - AI_WORKER_STALE_MS;
  const queued = jobs.filter(job => job.status === "queued");
  return {
    checkedAt: new Date().toISOString(),
    workerCount: workers.length,
    freshWorkerCount: workers.filter(worker => (
      ["online", "degraded"].includes(worker.status)
      && (safeDate(worker.heartbeatAt) || 0) >= freshAfter
    )).length,
    lastHeartbeatAt: workers[0]?.heartbeatAt || null,
    workers,
    queuedCount: queued.length,
    oldestQueuedAt: queued
      .map(job => job.created_at)
      .sort((a, b) => String(a).localeCompare(String(b)))[0] || null,
    activeCount: jobs.filter(job => (
      job.status === "processing" || job.status === "cancel_requested"
    )).length,
    failedLastHour: jobs.filter(job => (
      job.status === "failed"
      && (safeDate(job.completed_at) || 0) >= Date.now() - 60 * 60 * 1000
    )).length,
    failedLastDay: jobs.filter(job => (
      job.status === "failed"
      && (safeDate(job.completed_at) || 0) >= Date.now() - 24 * 60 * 60 * 1000
    )).length,
  };
}

export async function getAiOperationsSnapshot() {
  if (!configured.database) return localOperationsSnapshot();
  return supabaseRpc("get_ai_operations_snapshot_for_scope", {
    p_deployment_scope: AI_WORKER_DEPLOYMENT_SCOPE,
    p_worker_stale_seconds: Math.ceil(AI_WORKER_STALE_MS / 1000),
  });
}

export function evaluateAiOperations(
  snapshot = {},
  { expectedReleaseSha = AI_WORKER_RELEASE_SHA } = {},
) {
  const checkedAt = safeDate(snapshot.checkedAt) || Date.now();
  const oldestQueuedAt = safeDate(snapshot.oldestQueuedAt);
  const queueAgeMs = oldestQueuedAt === null
    ? 0
    : Math.max(0, checkedAt - oldestQueuedAt);
  const queuedCount = nonNegativeInteger(snapshot.queuedCount);
  const failedLastHour = nonNegativeInteger(snapshot.failedLastHour);
  const freshWorkerCount = nonNegativeInteger(snapshot.freshWorkerCount);
  const lastHeartbeatAt = safeDate(snapshot.lastHeartbeatAt);
  const heartbeatAgeMs = lastHeartbeatAt === null
    ? null
    : Math.max(0, checkedAt - lastHeartbeatAt);
  const workers = Array.isArray(snapshot.workers) ? snapshot.workers : [];
  const freshWorkers = workers.filter(worker => (
    ["online", "degraded"].includes(worker.status)
    && (safeDate(worker.heartbeatAt) || 0) >= checkedAt - AI_WORKER_STALE_MS
  ));
  const workerReleaseCompatible = expectedReleaseSha
    ? freshWorkers.length === freshWorkerCount
      && freshWorkers.every(worker => worker.releaseSha === expectedReleaseSha)
    : null;

  let status = "healthy";
  const reasons = [];
  if (freshWorkerCount < 1) {
    status = "worker_unavailable";
    reasons.push("worker_heartbeat_stale");
  }
  if (workerReleaseCompatible === false) {
    if (status === "healthy") status = "worker_release_mismatch";
    reasons.push("worker_release_mismatch");
  }
  if (
    queuedCount >= AI_QUEUE_ALERT_DEPTH
    || queueAgeMs >= AI_QUEUE_ALERT_AGE_MS
  ) {
    if (status === "healthy") status = "queue_backlogged";
    reasons.push("queue_backlogged");
  }
  if (failedLastHour >= AI_FAILURE_ALERT_COUNT) {
    if (status === "healthy") status = "generation_failures";
    reasons.push("generation_failures");
  }

  return {
    ok: reasons.length === 0,
    status,
    checkedAt: new Date(checkedAt).toISOString(),
    reasons,
    worker: {
      deploymentScope: snapshot.deploymentScope
        || AI_WORKER_DEPLOYMENT_SCOPE,
      freshCount: freshWorkerCount,
      totalCount: nonNegativeInteger(snapshot.workerCount),
      lastHeartbeatAt: snapshot.lastHeartbeatAt || null,
      heartbeatAgeMs,
      staleAfterMs: AI_WORKER_STALE_MS,
      expectedReleaseSha: expectedReleaseSha || null,
      releaseCompatible: workerReleaseCompatible,
    },
    queue: {
      queuedCount,
      activeCount: nonNegativeInteger(snapshot.activeCount),
      oldestQueuedAt: snapshot.oldestQueuedAt || null,
      oldestQueuedAgeMs: queueAgeMs,
      alertDepth: AI_QUEUE_ALERT_DEPTH,
      alertAgeMs: AI_QUEUE_ALERT_AGE_MS,
    },
    failures: {
      lastHour: failedLastHour,
      lastDay: nonNegativeInteger(snapshot.failedLastDay),
      alertCount: AI_FAILURE_ALERT_COUNT,
    },
  };
}

export async function getAiOperationsHealth() {
  const snapshot = await getAiOperationsSnapshot();
  return {
    ...evaluateAiOperations(snapshot),
    workers: Array.isArray(snapshot?.workers) ? snapshot.workers : [],
  };
}

function deploymentMatches(item, jobById) {
  return (item?.deployment_scope || jobById.get(item?.generation_id)?.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE) === AI_WORKER_DEPLOYMENT_SCOPE;
}

function operatorUserRef(value) {
  const id = String(value || "").trim();
  return id ? `用户 ${id.slice(0, 8)}` : "匿名用户";
}

function generationFailureCategory(job) {
  const message = String(job?.error_message || "").toLowerCase();
  if (/timeout|timed out|超时|504/.test(message)) return "timeout";
  if (/429|rate|quota|限流|频繁/.test(message)) return "rate_limited";
  if (/safety|blocked|review|安全|审核/.test(message)) return "safety";
  if (/provider|openai|doubao|ark|供应商/.test(message)) return "provider";
  return "unknown";
}

function publicAiManualTask(task, events = []) {
  return {
    id:task.id,
    deploymentScope:task.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE,
    taskType:task.task_type,
    sourceType:task.source_type,
    sourceId:task.source_id,
    generationId:task.generation_id || null,
    safetyEventId:task.safety_event_id || null,
    userRef:operatorUserRef(task.user_id),
    title:task.title,
    priority:task.priority,
    status:task.status,
    assignedTo:task.assigned_to ? operatorUserRef(task.assigned_to) : null,
    reason:task.reason,
    resolution:task.resolution || null,
    createdAt:task.created_at,
    updatedAt:task.updated_at,
    resolvedAt:task.resolved_at || null,
    events:events
      .filter(event => event.task_id === task.id)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, 20)
      .map(event => ({
        id:event.id,
        action:event.action,
        fromStatus:event.from_status || null,
        toStatus:event.to_status,
        reason:event.reason,
        actorRef:event.actor_id ? operatorUserRef(event.actor_id) : "系统",
        createdAt:event.created_at,
      })),
  };
}

export function buildAiOperationsDashboard({
  snapshot = {},
  aggregate = null,
  jobs = [],
  costEvents = [],
  safetyEvents = [],
  admissions = [],
  manualTasks = [],
  operationsEvents = [],
} = {}, now = new Date()) {
  const nowMs = now.getTime();
  const dayStart = nowMs - DAY_MS;
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const jobById = new Map(jobs.map(job => [job.id, job]));
  const scopedJobs = jobs.filter(job => deploymentMatches(job, jobById));
  const scopedCosts = costEvents.filter(item => deploymentMatches(item, jobById));
  const scopedSafety = safetyEvents.filter(item => deploymentMatches(item, jobById));
  const scopedAdmissions = admissions.filter(item => deploymentMatches(item, jobById));
  const scopedTasks = manualTasks.filter(item => deploymentMatches(item, jobById));
  const scopedOperationsEvents = operationsEvents.filter(item => deploymentMatches(item, jobById));
  const finished24h = scopedJobs.filter(job => {
    const completedAt = safeDate(job.completed_at || job.updated_at);
    return completedAt !== null && completedAt >= dayStart && ["completed", "failed", "cancelled"].includes(job.status);
  });
  const failed24h = finished24h.filter(job => job.status === "failed").length;
  const completed24h = finished24h.filter(job => job.status === "completed").length;
  const admissionsToday = scopedAdmissions.filter(item => (safeDate(item.created_at) || 0) >= dayStart);
  const usageByUser = new Map();
  for (const admission of admissionsToday) usageByUser.set(admission.user_id, (usageByUser.get(admission.user_id) || 0) + 1);
  const categoryCounts = new Map();
  for (const event of scopedSafety.filter(item => (safeDate(item.created_at) || 0) >= dayStart)) {
    for (const category of event.categories || []) categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
  }
  const costSum = threshold => scopedCosts
    .filter(item => (safeDate(item.started_at) || 0) >= threshold && item.provider_invoked)
    .reduce((sum, item) => sum + nonNegativeInteger(item.estimated_cost_micros), 0);
  const providerMap = new Map();
  for (const item of scopedCosts.filter(event => event.provider_invoked && (safeDate(event.started_at) || 0) >= monthStart)) {
    const key = `${item.provider}:${item.model}`;
    const current = providerMap.get(key) || { provider:item.provider,model:item.model,attempts:0,estimatedCostMicros:0 };
    current.attempts += 1;
    current.estimatedCostMicros += nonNegativeInteger(item.estimated_cost_micros);
    providerMap.set(key, current);
  }
  const safety24h = scopedSafety.filter(item => (safeDate(item.created_at) || 0) >= dayStart);
  const health = evaluateAiOperations(snapshot);
  const activeTasks = scopedTasks.filter(item => ACTIVE_MANUAL_TASK_STATUSES.has(item.status));
  const aggregateReliability = aggregate?.reliability || null;
  const aggregateQuota = aggregate?.quota || null;
  const aggregateCost = aggregate?.cost || null;
  const aggregateSafety = aggregate?.safety || null;

  return {
    checkedAt:now.toISOString(),
    deploymentScope:AI_WORKER_DEPLOYMENT_SCOPE,
    health:{
      ...health,
      workers:(snapshot.workers || []).map(worker => ({
        workerId:worker.workerId,
        runtimeName:worker.runtimeName,
        deploymentScope:worker.deploymentScope || AI_WORKER_DEPLOYMENT_SCOPE,
        releaseSha:worker.releaseSha || null,
        status:worker.status,
        heartbeatAt:worker.heartbeatAt,
        processedCount:nonNegativeInteger(worker.processedCount),
        failedCount:nonNegativeInteger(worker.failedCount),
        lastJobAt:worker.lastJobAt || null,
        lastErrorAt:worker.lastErrorAt || null,
      })),
    },
    reliability:{
      completed24h:nonNegativeInteger(aggregateReliability?.completed24h ?? completed24h),
      failed24h:nonNegativeInteger(aggregateReliability?.failed24h ?? failed24h),
      cancelled24h:nonNegativeInteger(aggregateReliability?.cancelled24h ?? finished24h.filter(job => job.status === "cancelled").length),
      failureRate:Number(aggregateReliability?.failureRate ?? (completed24h + failed24h ? ((failed24h / (completed24h + failed24h)) * 100).toFixed(1) : 0)),
    },
    quota:{
      dailyLimitPerUser:AI_DAILY_GENERATION_LIMIT,
      activeLimitPerUser:AI_MAX_ACTIVE_GENERATIONS,
      minimumIntervalMs:AI_MIN_GENERATION_INTERVAL_MS,
      admissionsToday:nonNegativeInteger(aggregateQuota?.admissionsToday ?? admissionsToday.length),
      activeUsers:nonNegativeInteger(aggregateQuota?.activeUsers ?? usageByUser.size),
      topConsumers:Array.isArray(aggregateQuota?.topConsumers) ? aggregateQuota.topConsumers.map(item => ({ userRef:operatorUserRef(item.userId),count:nonNegativeInteger(item.count) })) : [...usageByUser.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([userId, count]) => ({ userRef:operatorUserRef(userId),count })),
    },
    cost:{
      currency:aggregateCost?.currency || scopedCosts.find(item => item.currency)?.currency || AI_COST_CURRENCY,
      todayEstimatedMicros:nonNegativeInteger(aggregateCost?.todayEstimatedMicros ?? costSum(dayStart)),
      monthEstimatedMicros:nonNegativeInteger(aggregateCost?.monthEstimatedMicros ?? costSum(monthStart)),
      invokedAttempts:nonNegativeInteger(aggregateCost?.invokedAttempts ?? scopedCosts.filter(item => item.provider_invoked && (safeDate(item.started_at) || 0) >= monthStart).length),
      providerBreakdown:Array.isArray(aggregateCost?.providerBreakdown) ? aggregateCost.providerBreakdown.map(item => ({ provider:String(item.provider || "unknown"),model:String(item.model || "unknown"),attempts:nonNegativeInteger(item.attempts),estimatedCostMicros:nonNegativeInteger(item.estimatedCostMicros) })) : [...providerMap.values()].sort((a, b) => b.estimatedCostMicros - a.estimatedCostMicros),
      accountingBasis:"estimated",
    },
    safety:{
      total24h:nonNegativeInteger(aggregateSafety?.total24h ?? safety24h.length),
      review24h:nonNegativeInteger(aggregateSafety?.review24h ?? safety24h.filter(item => item.decision === "review").length),
      blocked24h:nonNegativeInteger(aggregateSafety?.blocked24h ?? safety24h.filter(item => item.decision === "block").length),
      categories:Array.isArray(aggregateSafety?.categories) ? aggregateSafety.categories.map(item => ({ category:String(item.category || "unknown"),count:nonNegativeInteger(item.count) })) : [...categoryCounts.entries()].sort((a, b) => b[1] - a[1]).map(([category, count]) => ({ category,count })),
      events:scopedSafety.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 40).map(item => ({
        id:item.id,
        userRef:operatorUserRef(item.user_id),
        requestType:item.request_type,
        stage:item.stage,
        decision:item.decision,
        enforcementMode:item.enforcement_mode,
        policyVersion:item.policy_version,
        categories:item.categories || [],
        ruleIds:item.rule_ids || [],
        createdAt:item.created_at,
      })),
    },
    queue:{
      jobs:scopedJobs.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 60).map(job => ({
        id:job.id,
        userRef:operatorUserRef(job.user_id),
        status:job.status,
        mode:job.mode,
        model:job.model,
        attemptCount:nonNegativeInteger(job.attempt_count),
        failureCategory:job.status === "failed" ? generationFailureCategory(job) : null,
        createdAt:job.created_at,
        startedAt:job.started_at || null,
        completedAt:job.completed_at || null,
      })),
    },
    manual:{
      open:activeTasks.filter(item => item.status === "open").length,
      inProgress:activeTasks.filter(item => item.status === "in_progress").length,
      highPriority:activeTasks.filter(item => ["high", "critical"].includes(item.priority)).length,
      tasks:scopedTasks.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 100).map(task => publicAiManualTask(task, scopedOperationsEvents)),
    },
  };
}

async function loadAiOperationsData() {
  if (!configured.database) {
    const db = await readLocalDb();
    return {
      snapshot:await localOperationsSnapshot(),
      aggregate:null,
      jobs:db.generations || [],
      costEvents:db.generationCostEvents || [],
      safetyEvents:db.generationSafetyEvents || [],
      admissions:db.generationAdmissions || [],
      manualTasks:db.aiManualTasks || [],
      operationsEvents:db.aiOperationsEvents || [],
    };
  }
  const encodedScope = encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE);
  const [snapshot, aggregate, jobs, costEvents, safetyEvents, admissions, manualTasks, operationsEvents] = await Promise.all([
    getAiOperationsSnapshot(),
    supabaseRpc("get_ai_operations_metrics_for_scope", { p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE }),
    supabaseRequest("generation_jobs", { query:`?select=id,user_id,status,mode,model,error_message,attempt_count,deployment_scope,created_at,updated_at,started_at,completed_at&deployment_scope=eq.${encodedScope}&order=created_at.desc&limit=1500` }),
    supabaseRequest("generation_cost_events", { query:`?select=id,generation_id,status,provider,model,provider_invoked,estimated_cost_micros,currency,deployment_scope,started_at,completed_at&deployment_scope=eq.${encodedScope}&order=started_at.desc&limit=3000` }),
    supabaseRequest("ai_content_safety_events", { query:`?select=id,user_id,request_type,stage,decision,enforcement_mode,policy_version,categories,rule_ids,deployment_scope,created_at&deployment_scope=eq.${encodedScope}&order=created_at.desc&limit=1000` }),
    supabaseRequest("ai_generation_admissions", { query:`?select=id,generation_id,user_id,request_kind,deployment_scope,created_at&deployment_scope=eq.${encodedScope}&order=created_at.desc&limit=3000` }),
    supabaseRequest("ai_manual_tasks", { query:`?select=*&deployment_scope=eq.${encodedScope}&order=created_at.desc&limit=500` }),
    supabaseRequest("ai_operations_events", { query:`?select=*&deployment_scope=eq.${encodedScope}&order=created_at.desc&limit=2000` }),
  ]);
  return { snapshot,aggregate,jobs:jobs || [],costEvents:costEvents || [],safetyEvents:safetyEvents || [],admissions:admissions || [],manualTasks:manualTasks || [],operationsEvents:operationsEvents || [] };
}

export async function getAiOperationsDashboard() {
  return buildAiOperationsDashboard(await loadAiOperationsData());
}

function aiOperationsConflict(message) {
  return Object.assign(new Error(message), {
    statusCode:409,
    code:"AI_MANUAL_TASK_IDEMPOTENCY_CONFLICT",
  });
}

async function retryGenerationFromDatabaseTask({
  taskId,
  actorId,
  reason,
  sourceEventKey,
}) {
  const replay = await supabaseRequest("ai_operations_events", {
    query:`?select=task_id,action&source_event_key=eq.${encodeURIComponent(sourceEventKey)}&limit=1`,
  });
  if (replay?.[0]) {
    if (replay[0].task_id !== taskId || replay[0].action !== "retry_generation") {
      throw aiOperationsConflict("幂等键已用于其他 AI 运营操作");
    }
    return;
  }

  const tasks = await supabaseRequest("ai_manual_tasks", {
    query:`?select=id,task_type,generation_id,status&id=eq.${encodeURIComponent(taskId)}&limit=1`,
  });
  const task=tasks?.[0];
  if (!task || task.task_type !== "generation_failure" || !task.generation_id) {
    throw Object.assign(new Error("人工任务不存在或不能重试"), { statusCode:404 });
  }
  const jobs = await supabaseRequest("generation_jobs", {
    query:`?select=id,user_id,status,input,deployment_scope&id=eq.${encodeURIComponent(task.generation_id)}&limit=1`,
  });
  const job=jobs?.[0];
  if (!job?.user_id) {
    throw Object.assign(new Error("生成任务不存在或不能重试"), { statusCode:409 });
  }

  const preparedSafety=await prepareGenerationSafety(job.input, {
    requestId:job.id,
    userId:job.user_id,
    requestType:"product_retry",
    stage:"retry",
  });
  if (preparedSafety.shouldReject) {
    // A rejected operator retry must remain visible, while the original manual
    // task stays open. The successful path is committed atomically by the RPC.
    await persistPreparedGenerationSafety(preparedSafety);
  }
  const safety=atomicGenerationSafetyPayload(preparedSafety);
  const budget=await getGenerationBudget(job.user_id,"product");
  await supabaseRpc("retry_ai_generation_from_task_idempotent_v2", {
    p_task_id:taskId,
    p_actor_id:actorId,
    p_reason:reason,
    p_source_event_key:sourceEventKey,
    p_daily_limit:AI_DAILY_GENERATION_LIMIT,
    p_active_limit:AI_MAX_ACTIVE_GENERATIONS,
    p_min_interval_ms:AI_MIN_GENERATION_INTERVAL_MS,
    p_expected_price_version:budget.priceVersion,
    p_normalized_policy_text:safety.normalizedPolicyText,
    p_policy_decision:safety.policyDecision,
    p_policy_rule_ids:safety.policyRuleIds,
    p_policy_matched_count:safety.policyMatchedCount,
    p_policy_rule_ids_truncated:safety.policyRuleIdsTruncated,
    p_policy_version:safety.policyVersion,
    p_safety_event:safety.event,
  });
}

export async function transitionAiManualTask({ taskId,actorId,action,reason,sourceEventKey }) {
  if (configured.database) {
    if (action === "retry_generation") {
      await retryGenerationFromDatabaseTask({
        taskId,actorId,reason,sourceEventKey,
      });
    } else {
      await supabaseRpc("transition_ai_manual_task_idempotent", {
        p_task_id:taskId,
        p_actor_id:actorId,
        p_action:action,
        p_reason:reason,
        p_source_event_key:sourceEventKey,
      });
    }
    const [tasks,events] = await Promise.all([
      supabaseRequest("ai_manual_tasks", { query:`?select=*&id=eq.${encodeURIComponent(taskId)}&limit=1` }),
      supabaseRequest("ai_operations_events", { query:`?select=*&task_id=eq.${encodeURIComponent(taskId)}&order=created_at.desc&limit=50` }),
    ]);
    return publicAiManualTask(tasks?.[0], events || []);
  }

  const db = await readLocalDb();
  db.aiManualTasks ||= [];
  db.aiOperationsEvents ||= [];
  db.platformAdminAuditEvents ||= [];
  const replay = db.aiOperationsEvents.find(item => item.source_event_key === sourceEventKey);
  if (replay) {
    if (replay.task_id !== taskId || replay.action !== action) throw Object.assign(new Error("幂等键已用于其他 AI 运营操作"),{ statusCode:409 });
    return publicAiManualTask(db.aiManualTasks.find(item => item.id === taskId),db.aiOperationsEvents);
  }
  const index = db.aiManualTasks.findIndex(item => item.id === taskId);
  const task = db.aiManualTasks[index];
  if (!task) throw Object.assign(new Error("人工任务不存在"),{ statusCode:404 });
  if (!ACTIVE_MANUAL_TASK_STATUSES.has(task.status)) throw Object.assign(new Error("人工任务状态已变化，请刷新后重试"),{ statusCode:409 });
  if (action === "claim" && task.status !== "open") throw Object.assign(new Error("人工任务已被接管"),{ statusCode:409 });
  const fromStatus = task.status;
  let nextStatus = action === "claim" ? "in_progress" : action === "retry_generation" ? "resolved" : action === "resolve" ? "resolved" : "dismissed";
  if (action === "retry_generation") {
    const jobIndex = (db.generations || []).findIndex(item => item.id === task.generation_id);
    const job = db.generations?.[jobIndex];
    if (!job || job.status !== "failed" || !job.user_id || job.input?.generationKind !== "product" || job.input?.retryable === false) throw Object.assign(new Error("生成任务当前不能重新排队"),{ statusCode:409 });
    const today = Date.now() - DAY_MS;
    const userAdmissions = (db.generationAdmissions || []).filter(item => item.user_id === job.user_id && (safeDate(item.created_at) || 0) >= today);
    if (userAdmissions.length >= AI_DAILY_GENERATION_LIMIT) throw Object.assign(new Error("该用户今日 AI 额度已用完"),{ statusCode:429,code:"AI_DAILY_QUOTA_EXCEEDED" });
    const active = (db.generations || []).filter(item => item.user_id === job.user_id && ACTIVE_GENERATION_STATUSES.has(item.status)).length;
    if (active >= AI_MAX_ACTIVE_GENERATIONS) throw Object.assign(new Error("该用户进行中的 AI 任务已达上限"),{ statusCode:429,code:"AI_ACTIVE_LIMIT_EXCEEDED" });
    db.generations[jobIndex] = { ...job,status:"queued",error_message:null,started_at:null,cancel_requested_at:null,completed_at:null,updated_at:new Date().toISOString(),input:{ ...job.input,retryable:false } };
    db.generationAdmissions ||= [];
    db.generationAdmissions.unshift({ id:crypto.randomUUID(),generation_id:job.id,user_id:job.user_id,request_kind:"retry",deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,created_at:new Date().toISOString() });
  }
  const now = new Date().toISOString();
  const updated = { ...task,status:nextStatus,assigned_to:action === "claim" ? actorId : task.assigned_to || actorId,resolution:action === "claim" ? task.resolution : reason,resolved_at:action === "claim" ? null : now,updated_at:now };
  db.aiManualTasks[index] = updated;
  db.aiOperationsEvents.unshift({ id:crypto.randomUUID(),task_id:taskId,deployment_scope:task.deployment_scope,actor_id:actorId,action,from_status:fromStatus,to_status:nextStatus,reason,source_event_key:sourceEventKey,metadata:action === "retry_generation" ? { generationId:task.generation_id } : {},created_at:now });
  db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actorId,permission:"platform.ai.manage",action:`ai.task.${action}`,resource_type:"ai_manual_task",resource_id:taskId,source_event_key:`${sourceEventKey}:audit`,reason,before_state:{ status:fromStatus },after_state:{ status:nextStatus },metadata:{ taskType:task.task_type,deploymentScope:task.deployment_scope },created_at:now });
  await writeLocalDb(db);
  return publicAiManualTask(updated,db.aiOperationsEvents);
}
