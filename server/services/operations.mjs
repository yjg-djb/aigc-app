import crypto from "node:crypto";
import {
  AI_FAILURE_ALERT_COUNT,
  AI_QUEUE_ALERT_AGE_MS,
  AI_QUEUE_ALERT_DEPTH,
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

const WORKER_STATUSES = new Set(["online", "degraded", "stopping"]);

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
  const startedAt = new Date(input.startedAt || Date.now()).toISOString();
  return {
    worker_id: workerId,
    runtime_name: runtimeName || "ai-worker",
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

export function createWorkerRuntimeIdentity(runtimeName = "ai-worker") {
  return {
    workerId: crypto.randomUUID(),
    runtimeName: String(runtimeName || "ai-worker").trim().slice(0, 100)
      || "ai-worker",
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
  const jobs = db.generations || [];
  const workers = (db.workerHeartbeats || [])
    .map(worker => ({
      workerId: worker.worker_id,
      runtimeName: worker.runtime_name,
      releaseSha: worker.release_sha,
      status: worker.status,
      startedAt: worker.started_at,
      heartbeatAt: worker.heartbeat_at,
      processedCount: nonNegativeInteger(worker.processed_count),
      failedCount: nonNegativeInteger(worker.failed_count),
      lastJobAt: worker.last_job_at,
      lastErrorAt: worker.last_error_at,
    }))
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
  return supabaseRpc("get_ai_operations_snapshot", {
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
