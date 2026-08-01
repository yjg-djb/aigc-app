import crypto from "node:crypto";
import {
  AI_DAILY_GENERATION_LIMIT,
  AI_MAX_ACTIVE_GENERATIONS,
  AI_MIN_GENERATION_INTERVAL_MS,
  AI_WORKER_DEPLOYMENT_SCOPE,
  configured,
} from "../config.mjs";
import {
  readLocalDb,
  supabaseRpc,
  supabaseRequest,
  upsertRecord,
  writeLocalDb,
} from "../repositories/data.mjs";
import { openLocalGenerationFailureTask } from "./ai-manual-tasks.mjs";
import {
  normalizeGenerationBillingError,
  reserveLocalGenerationCredits,
  settleGenerationCredits,
} from "./generation-billing.mjs";

const ACTIVE_STATUSES = new Set(["queued", "processing", "cancel_requested"]);
const CANCELLABLE_STATUSES = new Set(["queued", "processing"]);
const ADMISSION_ERROR_MESSAGES = {
  AI_DAILY_QUOTA_EXCEEDED: "今天的 AI 生成额度已用完，请明天再试",
  AI_ACTIVE_LIMIT_EXCEEDED: "已有生成任务正在处理中，请等待完成后再试",
  AI_REQUEST_TOO_FAST: "操作过快，请稍后再试",
  AI_RETRY_NOT_ALLOWED: "当前生成任务不能重试",
  AI_ADMISSION_IDEMPOTENCY_CONFLICT: "生成请求标识已用于其他内容，请刷新后重试",
  POLICY_SNAPSHOT_CHANGED: "平台策略已更新，请重新确认生成内容",
  AI_SAFETY_EVENT_INVALID: "AI 安全审计数据不完整，请稍后重试",
};
let localAdmissionQueue = Promise.resolve();

function serializeLocalAdmission(task) {
  const run = localAdmissionQueue.then(task, task);
  localAdmissionQueue = run.catch(() => undefined);
  return run;
}

function createAdmissionError(code, details) {
  const retryAfterSeconds = code === "AI_REQUEST_TOO_FAST"
    ? Math.max(
        1,
        Number(details)
          || Math.ceil(AI_MIN_GENERATION_INTERVAL_MS / 1000),
      )
    : undefined;
  return Object.assign(
    new Error(ADMISSION_ERROR_MESSAGES[code] || "AI 生成请求暂时无法受理"),
    {
      statusCode: ["AI_RETRY_NOT_ALLOWED","AI_ADMISSION_IDEMPOTENCY_CONFLICT","POLICY_SNAPSHOT_CHANGED"].includes(code)
        ? 409
        : code === "AI_SAFETY_EVENT_INVALID" ? 503 : 429,
      code,
      publicMessage: ADMISSION_ERROR_MESSAGES[code],
      ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
    },
  );
}

export function normalizeGenerationAdmissionError(error) {
  const message=String(error?.message || "");
  const code = Object.keys(ADMISSION_ERROR_MESSAGES).find(item => message.includes(item))
    || error?.code;
  if (!Object.hasOwn(ADMISSION_ERROR_MESSAGES, code)) return error;
  return createAdmissionError(code, error?.details);
}

function assertLocalAdmission(db, userId, now) {
  const utcDayStart = new Date(now);
  utcDayStart.setUTCHours(0, 0, 0, 0);
  const admissions = (db.generationAdmissions || [])
    .filter(item => item.user_id === userId);
  if (
    admissions.filter(item => new Date(item.created_at) >= utcDayStart).length
    >= AI_DAILY_GENERATION_LIMIT
  ) {
    throw createAdmissionError("AI_DAILY_QUOTA_EXCEEDED");
  }
  const activeCount = (db.generations || []).filter(
    item => item.user_id === userId && ACTIVE_STATUSES.has(item.status),
  ).length;
  if (activeCount >= AI_MAX_ACTIVE_GENERATIONS) {
    throw createAdmissionError("AI_ACTIVE_LIMIT_EXCEEDED");
  }
  const latestTimestamp = admissions.reduce(
    (latest, item) => Math.max(latest, new Date(item.created_at).getTime()),
    0,
  );
  const retryAfterMs = latestTimestamp + AI_MIN_GENERATION_INTERVAL_MS - now.getTime();
  if (retryAfterMs > 0) {
    throw createAdmissionError(
      "AI_REQUEST_TOO_FAST",
      Math.ceil(retryAfterMs / 1000),
    );
  }
}

export function isRetryableGenerationFailure(error) {
  const statusCode = Number(error?.statusCode || 0);
  return !statusCode
    || statusCode === 408
    || statusCode === 429
    || statusCode >= 500;
}

export function isGenerationRetryable(status, input = {}) {
  return status === "failed" && input.retryable !== false;
}

export function publicGenerationJob(job) {
  if (!job) return null;
  const retryable = isGenerationRetryable(job.status, job.input);
  return {
    generationId: job.id,
    status: job.status,
    mode: job.mode,
    model: job.model,
    imageUrl: job.image_url,
    errorMessage: retryable
      ? "图像服务暂时未完成，请重试"
      : job.error_message,
    retryable,
    createdAt: job.created_at,
    updatedAt: job.updated_at || job.created_at,
    startedAt: job.started_at,
    cancelRequestedAt: job.cancel_requested_at,
    attemptCount: Number(job.attempt_count || 0),
    completedAt: job.completed_at,
    ...(job.input?.billingPriceVersion
      ? { billing: {
          estimatedCredits: Number(job.input.billingCredits || 0),
          priceVersion: job.input.billingPriceVersion,
          failurePolicy: job.input.billingFailurePolicy || "provider_invoked",
        } }
      : {}),
  };
}

export async function getGenerationJob(jobId, userId) {
  if (configured.database) {
    const rows = await supabaseRequest("generation_jobs", {
      query: `?select=*&id=eq.${encodeURIComponent(jobId)}&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    });
    return rows?.[0] || null;
  }
  const db = await readLocalDb();
  return db.generations.find(
    item => (
      item.id === jobId
      && item.user_id === userId
      && (item.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE)
        === AI_WORKER_DEPLOYMENT_SCOPE
    ),
  ) || null;
}

export async function createQueuedGenerationJob(record) {
  return upsertRecord("generation_jobs", "generations", {
    ...record,
    deployment_scope: record.deployment_scope
      || AI_WORKER_DEPLOYMENT_SCOPE,
    status: "queued",
    image_url: null,
    error_message: null,
    started_at: null,
    cancel_requested_at: null,
    attempt_count: Number(record.attempt_count || 0),
    updated_at: new Date().toISOString(),
    completed_at: null,
  });
}

function atomicSafetyArgs(safety) {
  if (!safety?.event || !safety.policyVersion) {
    throw createAdmissionError("AI_SAFETY_EVENT_INVALID");
  }
  return {
    p_normalized_policy_text:safety.normalizedPolicyText,
    p_policy_decision:safety.policyDecision,
    p_policy_rule_ids:safety.policyRuleIds,
    p_policy_matched_count:safety.policyMatchedCount,
    p_policy_rule_ids_truncated:safety.policyRuleIdsTruncated,
    p_policy_version:safety.policyVersion,
    p_safety_event:safety.event,
  };
}

export async function getGenerationAdmissionReplay(jobId,userId,stage,safety) {
  if (!configured.database) return null;
  try {
    const rows=await supabaseRpc("get_ai_generation_admission_replay_v3",{
      p_generation_id:jobId,
      p_user_id:userId,
      p_stage:stage,
      p_input_fingerprint:safety?.event?.input_fingerprint || "",
    });
    return rows?.[0] || null;
  } catch (error) {
    throw normalizeGenerationBillingError(normalizeGenerationAdmissionError(error));
  }
}

export async function admitQueuedGenerationJob(record,safety=null) {
  const scopedRecord = {
    ...record,
    provider: record.provider,
    deployment_scope: record.deployment_scope
      || AI_WORKER_DEPLOYMENT_SCOPE,
  };
  if (configured.database) {
    try {
      const rows = await supabaseRpc("admit_new_ai_generation_job_v3", {
        p_job: scopedRecord,
        p_daily_limit: AI_DAILY_GENERATION_LIMIT,
        p_active_limit: AI_MAX_ACTIVE_GENERATIONS,
        p_min_interval_ms: AI_MIN_GENERATION_INTERVAL_MS,
        p_expected_price_version: record.input?.billingPriceVersion || null,
        ...atomicSafetyArgs(safety),
      });
      if (!rows?.[0]) {
        throw Object.assign(new Error("AI 生成任务未能入队"), {
          statusCode: 500,
        });
      }
      return rows[0];
    } catch (error) {
      throw normalizeGenerationBillingError(
        normalizeGenerationAdmissionError(error),
      );
    }
  }

  return serializeLocalAdmission(async () => {
    const db = await readLocalDb();
    const now = new Date();
    assertLocalAdmission(db, record.user_id, now);
    const job = {
      ...scopedRecord,
      status: "queued",
      image_url: null,
      error_message: null,
      started_at: null,
      cancel_requested_at: null,
      attempt_count: Number(record.attempt_count || 0),
      updated_at: now.toISOString(),
      completed_at: null,
    };
    reserveLocalGenerationCredits(
      db,
      job,
      record.input?.billingPriceVersion,
      1,
    );
    db.generations = [
      job,
      ...(db.generations || []).filter(item => item.id !== job.id),
    ].slice(0, 500);
    db.generationAdmissions = [
      {
        id: crypto.randomUUID(),
        generation_id: job.id,
        user_id: job.user_id,
        request_kind: "new",
        created_at: now.toISOString(),
      },
      ...(db.generationAdmissions || []),
    ].slice(0, 1000);
    await writeLocalDb(db);
    return job;
  });
}

async function transitionGenerationJob(jobId, userId, fromStatuses, patch) {
  const nextPatch = {
    ...patch,
    updated_at: new Date().toISOString(),
  };
  if (configured.database) {
    const statusFilter = fromStatuses.length === 1
      ? `status=eq.${fromStatuses[0]}`
      : `status=in.(${fromStatuses.join(",")})`;
    const rows = await supabaseRequest("generation_jobs", {
      method: "PATCH",
      query: `?id=eq.${encodeURIComponent(jobId)}&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&user_id=eq.${encodeURIComponent(userId)}&${statusFilter}`,
      body: nextPatch,
      prefer: "return=representation",
    });
    if (!rows?.[0]) {
      throw Object.assign(new Error("生成任务状态已变化，请刷新后重试"), {
        statusCode: 409,
      });
    }
    return rows[0];
  }

  const db = await readLocalDb();
  const index = db.generations.findIndex(
    item => (
      item.id === jobId
      && item.user_id === userId
      && (item.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE)
        === AI_WORKER_DEPLOYMENT_SCOPE
    ),
  );
  if (index < 0 || !fromStatuses.includes(db.generations[index].status)) {
    throw Object.assign(new Error("生成任务状态已变化，请刷新后重试"), {
      statusCode: 409,
    });
  }
  db.generations[index] = { ...db.generations[index], ...nextPatch };
  await writeLocalDb(db);
  return db.generations[index];
}

export async function startQueuedGenerationJob(jobId, userId, patch = {}) {
  const job = await getGenerationJob(jobId, userId);
  if (!job) {
    throw Object.assign(new Error("生成任务不存在或无权访问"), {
      statusCode: 404,
    });
  }
  return transitionGenerationJob(jobId, userId, ["queued"], {
    ...patch,
    status: "processing",
    error_message: null,
    started_at: new Date().toISOString(),
    cancel_requested_at: null,
    attempt_count: Number(job.attempt_count || 0) + 1,
    completed_at: null,
  });
}

export function updateQueuedGenerationJob(jobId, userId, patch = {}) {
  return transitionGenerationJob(jobId, userId, ["queued"], patch);
}

export async function requeueFailedGenerationJob(jobId, userId) {
  const job = await getGenerationJob(jobId, userId);
  if (!job) {
    throw Object.assign(new Error("生成任务不存在或无权访问"), {
      statusCode: 404,
    });
  }
  return transitionGenerationJob(jobId, userId, ["failed"], {
    status: "queued",
    error_message: null,
    started_at: null,
    cancel_requested_at: null,
    input: {
      ...job.input,
      retryable: false,
    },
    completed_at: null,
  });
}

export async function admitRetryGenerationJob(
  jobId,
  userId,
  expectedPriceVersion,
  safety=null,
) {
  if (configured.database) {
    try {
      const rows = await supabaseRpc("admit_retry_ai_generation_job_v3", {
        p_generation_id: jobId,
        p_user_id: userId,
        p_daily_limit: AI_DAILY_GENERATION_LIMIT,
        p_active_limit: AI_MAX_ACTIVE_GENERATIONS,
        p_min_interval_ms: AI_MIN_GENERATION_INTERVAL_MS,
        p_expected_price_version: expectedPriceVersion || null,
        ...atomicSafetyArgs(safety),
      });
      if (!rows?.[0]) throw createAdmissionError("AI_RETRY_NOT_ALLOWED");
      return rows[0];
    } catch (error) {
      throw normalizeGenerationBillingError(
        normalizeGenerationAdmissionError(error),
      );
    }
  }

  return serializeLocalAdmission(async () => {
    const db = await readLocalDb();
    const index = db.generations.findIndex(
      item => item.id === jobId && item.user_id === userId,
    );
    const job = db.generations[index];
    if (
      !job
      || job.status !== "failed"
      || job.input?.generationKind !== "product"
      || job.input?.retryable === false
    ) {
      throw createAdmissionError("AI_RETRY_NOT_ALLOWED");
    }
    const now = new Date();
    assertLocalAdmission(db, userId, now);
    reserveLocalGenerationCredits(
      db,
      job,
      expectedPriceVersion,
      Number(job.attempt_count || 0) + 1,
    );
    const queued = {
      ...job,
      status: "queued",
      error_message: null,
      started_at: null,
      cancel_requested_at: null,
      input: {
        ...job.input,
        retryable: false,
      },
      updated_at: now.toISOString(),
      completed_at: null,
    };
    db.generations[index] = queued;
    db.generationAdmissions = [
      {
        id: crypto.randomUUID(),
        generation_id: jobId,
        user_id: userId,
        request_kind: "retry",
        created_at: now.toISOString(),
      },
      ...(db.generationAdmissions || []),
    ].slice(0, 1000);
    await writeLocalDb(db);
    return queued;
  });
}

export async function listQueuedGenerationJobs(limit = 25) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  if (configured.database) {
    return supabaseRequest("generation_jobs", {
      query: `?select=*&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&status=eq.queued&order=created_at.asc&limit=${safeLimit}`,
    });
  }
  const db = await readLocalDb();
  return db.generations
    .filter(item => (
      item.status === "queued"
      && (item.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE)
        === AI_WORKER_DEPLOYMENT_SCOPE
    ))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .slice(0, safeLimit);
}

export async function claimNextQueuedGenerationJob() {
  const jobs = await listQueuedGenerationJobs();
  for (const job of jobs) {
    try {
      return await startQueuedGenerationJob(job.id, job.user_id);
    } catch (error) {
      if (error?.statusCode !== 409) throw error;
    }
  }
  return null;
}

export async function requestGenerationCancellation(jobId, userId) {
  const job = await getGenerationJob(jobId, userId);
  if (!job) {
    throw Object.assign(new Error("生成任务不存在或无权访问"), {
      statusCode: 404,
    });
  }
  if (job.status === "cancelled" || job.status === "cancel_requested") return job;
  if (!CANCELLABLE_STATUSES.has(job.status)) {
    throw Object.assign(new Error("当前生成任务不能取消"), {
      statusCode: 409,
    });
  }
  const now = new Date().toISOString();
  const cancelled = await transitionGenerationJob(jobId, userId, [job.status], {
    status: job.status === "queued" ? "cancelled" : "cancel_requested",
    cancel_requested_at: now,
    completed_at: job.status === "queued" ? now : null,
  });
  if (job.status === "queued") {
    await settleGenerationCredits({
      generationId: jobId,
      attemptCount: Number(job.attempt_count || 0) + 1,
      providerInvoked: false,
      finalStatus: "cancelled",
    });
  }
  return cancelled;
}

export function cancelRequestedGenerationJob(jobId, userId) {
  return transitionGenerationJob(jobId, userId, ["cancel_requested"], {
    status: "cancelled",
    error_message: null,
    completed_at: new Date().toISOString(),
  });
}

export async function completeGenerationJob(jobId, userId, patch) {
  return transitionGenerationJob(jobId, userId, ["processing"], {
    ...patch,
    status: "completed",
    error_message: null,
    completed_at: new Date().toISOString(),
  });
}

export async function failGenerationJob(jobId, userId, error) {
  const job = await getGenerationJob(jobId, userId);
  if (!job || !ACTIVE_STATUSES.has(job.status)) return job;
  if (job.status === "cancel_requested") {
    return cancelRequestedGenerationJob(jobId, userId);
  }
  const message = error instanceof Error
    ? error.message.slice(0, 500)
    : "图片生成失败";
  const retryable = isRetryableGenerationFailure(error);
  const failed = await transitionGenerationJob(jobId, userId, [job.status], {
    status: "failed",
    error_message: message,
    input: {
      ...job.input,
      retryable,
    },
    completed_at: new Date().toISOString(),
  });
  await openLocalGenerationFailureTask(failed);
  return failed;
}

export async function recoverStaleGenerationJobs(staleBefore) {
  const threshold = staleBefore instanceof Date
    ? staleBefore.toISOString()
    : new Date(staleBefore).toISOString();
  let jobs;
  if (configured.database) {
    jobs = await supabaseRequest("generation_jobs", {
      query: `?select=*&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&status=in.(processing,cancel_requested)&started_at=lt.${encodeURIComponent(threshold)}&order=started_at.asc&limit=100`,
    });
  } else {
    const db = await readLocalDb();
    jobs = db.generations.filter(item => (
      (item.status === "processing" || item.status === "cancel_requested")
      && (item.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE)
        === AI_WORKER_DEPLOYMENT_SCOPE
      && item.started_at
      && item.started_at < threshold
    ));
  }

  const recovered = [];
  for (const job of jobs || []) {
    try {
      if (job.status === "cancel_requested") {
        recovered.push(await cancelRequestedGenerationJob(job.id, job.user_id));
      } else {
        const timeoutError = Object.assign(
          new Error("生成任务处理超时，已安全释放，可重新排队"),
          { statusCode: 504 },
        );
        recovered.push(await failGenerationJob(job.id, job.user_id, timeoutError));
      }
    } catch (error) {
      if (error?.statusCode !== 409) throw error;
    }
  }
  return recovered.filter(Boolean);
}
