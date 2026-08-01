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
import {
  serializeError,
  shouldIncludeErrorStack,
  workerLogger,
} from "../observability.mjs";
import { reconcileRecoveredGenerationCost } from "./generation-costs.mjs";

export async function recoverStaleDesignGenerationJobs(now = Date.now()) {
  const recovered = await recoverStaleGenerationJobs(
    new Date(now - AI_JOB_STALE_MS),
  );
  for (const job of recovered) {
    await reconcileRecoveredGenerationCost(job).catch(error => {
      workerLogger.error("recovered_job_billing_reconciliation_failed", {
        generation_id: job.id,
        error: serializeError(error, {
          includeStack: shouldIncludeErrorStack(),
        }),
      });
    });
    await reconcileRecoveredDesignGeneration(job).catch(error => {
      workerLogger.error("recovered_job_reconciliation_failed", {
        generation_id: job.id,
        error: serializeError(error, {
          includeStack: shouldIncludeErrorStack(),
        }),
      });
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
