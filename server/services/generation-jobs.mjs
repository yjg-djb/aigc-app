import {
  configured,
} from "../config.mjs";
import {
  readLocalDb,
  supabaseRequest,
  upsertRecord,
  writeLocalDb,
} from "../repositories/data.mjs";

const ACTIVE_STATUSES = new Set(["queued", "processing"]);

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
    completed_at: null,
  });
}

async function transitionGenerationJob(jobId, userId, fromStatuses, patch) {
  if (configured.database) {
    const statusFilter = fromStatuses.length === 1
      ? `status=eq.${fromStatuses[0]}`
      : `status=in.(${fromStatuses.join(",")})`;
    const rows = await supabaseRequest("generation_jobs", {
      method: "PATCH",
      query: `?id=eq.${encodeURIComponent(jobId)}&user_id=eq.${encodeURIComponent(userId)}&${statusFilter}`,
      body: patch,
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
  db.generations[index] = { ...db.generations[index], ...patch };
  await writeLocalDb(db);
  return db.generations[index];
}

export function startQueuedGenerationJob(jobId, userId, patch = {}) {
  return transitionGenerationJob(jobId, userId, ["queued"], {
    ...patch,
    status: "processing",
    error_message: null,
    completed_at: null,
  });
}

export function claimFailedGenerationJob(jobId, userId) {
  return transitionGenerationJob(jobId, userId, ["failed"], {
    status: "processing",
    error_message: null,
    completed_at: null,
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
