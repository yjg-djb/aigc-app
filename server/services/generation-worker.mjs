import {
  AI_JOB_STALE_MS,
} from "../config.mjs";
import {
  claimNextQueuedGenerationJob,
  failGenerationJob,
  recoverStaleGenerationJobs,
} from "./generation-jobs.mjs";
import {
  processQueuedGenerationAsset,
} from "./generation.mjs";
import {
  processDesignGenerationJob,
  reconcileRecoveredDesignGeneration,
} from "./design-pipeline.mjs";

export async function recoverStaleDesignGenerationJobs(now = Date.now()) {
  const recovered = await recoverStaleGenerationJobs(
    new Date(now - AI_JOB_STALE_MS),
  );
  for (const job of recovered) {
    await reconcileRecoveredDesignGeneration(job).catch(error => {
      console.error(
        `[atelier-worker] failed to reconcile recovered job ${job.id}:`,
        error,
      );
    });
  }
  return recovered;
}

export async function processNextGenerationJob(options = {}) {
  const job = await claimNextQueuedGenerationJob();
  if (!job) return null;
  try {
    await options.onClaim?.(job);
    const designResult = await processDesignGenerationJob(job);
    return designResult || processQueuedGenerationAsset(job);
  } catch (error) {
    await failGenerationJob(job.id, job.user_id, error).catch(() => undefined);
    throw error;
  }
}
