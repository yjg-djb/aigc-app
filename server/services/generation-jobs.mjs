import {
  configured,
} from "../config.mjs";
import {
  readLocalDb,
  supabaseRequest,
  upsertRecord,
  writeLocalDb,
} from "../repositories/data.mjs";

const ACTIVE_STATUSES = new Set(["queued", "processing", "cancel_requested"]);
const CANCELLABLE_STATUSES = new Set(["queued", "processing"]);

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
  };
}

export async function getGenerationJob(jobId, userId) {
  if (configured.database) {
    const rows = await supabaseRequest("generation_jobs", {
      query: `?select=*&id=eq.${encodeURIComponent(jobId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    });
    return rows?.[0] || null;
  }
  const db = await readLocalDb();
  return db.generations.find(
    item => item.id === jobId && item.user_id === userId,
  ) || null;
}

export async function createQueuedGenerationJob(record) {
  return upsertRecord("generation_jobs", "generations", {
    ...record,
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
      query: `?id=eq.${encodeURIComponent(jobId)}&user_id=eq.${encodeURIComponent(userId)}&${statusFilter}`,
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
    item => item.id === jobId && item.user_id === userId,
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

export async function listQueuedGenerationJobs(limit = 25) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  if (configured.database) {
    return supabaseRequest("generation_jobs", {
      query: `?select=*&status=eq.queued&order=created_at.asc&limit=${safeLimit}`,
    });
  }
  const db = await readLocalDb();
  return db.generations
    .filter(item => item.status === "queued")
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
  return transitionGenerationJob(jobId, userId, [job.status], {
    status: job.status === "queued" ? "cancelled" : "cancel_requested",
    cancel_requested_at: now,
    completed_at: job.status === "queued" ? now : null,
  });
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
  return transitionGenerationJob(jobId, userId, [job.status], {
    status: "failed",
    error_message: message,
    input: {
      ...job.input,
      retryable,
    },
    completed_at: new Date().toISOString(),
  });
}

export async function recoverStaleGenerationJobs(staleBefore) {
  const threshold = staleBefore instanceof Date
    ? staleBefore.toISOString()
    : new Date(staleBefore).toISOString();
  let jobs;
  if (configured.database) {
    jobs = await supabaseRequest("generation_jobs", {
      query: `?select=*&status=in.(processing,cancel_requested)&started_at=lt.${encodeURIComponent(threshold)}&order=started_at.asc&limit=100`,
    });
  } else {
    const db = await readLocalDb();
    jobs = db.generations.filter(item => (
      (item.status === "processing" || item.status === "cancel_requested")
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
