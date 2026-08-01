import {
  AI_JOB_STALE_MS,
  ALERT_EVALUATION_INTERVAL_MS,
  AI_WORKER_HEARTBEAT_MS,
  AI_WORKER_DEPLOYMENT_SCOPE,
  AI_WORKER_POLL_MS,
  AI_WORKER_RECOVERY_MS,
  AI_WORKER_RELEASE_SHA,
  AI_WORKER_RUNTIME_NAME,
  AI_WORKER_STALE_MS,
  configured,
} from "./config.mjs";
import {
  processNextGenerationJob,
  recoverStaleDesignGenerationJobs,
} from "./services/generation-worker.mjs";
import {
  processNextCatalogTask,
  recoverStaleCatalogTasks,
} from "./services/catalog-batch-tasks.mjs";
import {
  createWorkerRuntimeIdentity,
  recordWorkerHeartbeat,
} from "./services/operations.mjs";
import { processNextRefundRetry } from "./services/refund-retries.mjs";
import {
  processNextAccountDeletion,
  processNextAccountExport,
} from "./services/account-worker.mjs";
import {
  evaluateSloAlertTransitionsForDelivery,
  processNextAlertDelivery,
} from "./services/alert-delivery.mjs";
import {
  resolveAlertDeliveryAdapter,
} from "./services/alert-delivery-adapters.mjs";
import {
  serializeError,
  shouldIncludeErrorStack,
  workerLogger,
} from "./observability.mjs";

const runOnce = process.argv.includes("--once");
let stopping = false;
let nextRecoveryAt = 0;
let nextAlertEvaluationAt = 0;
let currentJobId = null;
let processedCount = 0;
let failedCount = 0;
let lastJobAt = null;
let lastErrorAt = null;
let runtimeStatus = "online";
let heartbeatInFlight = null;
let lastHeartbeatErrorLogAt = 0;
const runtimeIdentity = createWorkerRuntimeIdentity(AI_WORKER_RUNTIME_NAME);
const alertDeliveryState = resolveAlertDeliveryAdapter();

process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});

const delay = milliseconds => new Promise(resolve => {
  setTimeout(resolve, milliseconds);
});

async function writeHeartbeat(status = runtimeStatus) {
  if (heartbeatInFlight) return heartbeatInFlight;
  heartbeatInFlight = recordWorkerHeartbeat({
    ...runtimeIdentity,
    releaseSha:AI_WORKER_RELEASE_SHA,
    status,
    currentJobId,
    processedCount,
    failedCount,
    lastJobAt,
    lastErrorAt,
  })
    .catch(error => {
      if (Date.now() - lastHeartbeatErrorLogAt >= 60000) {
        lastHeartbeatErrorLogAt = Date.now();
        workerLogger.error("heartbeat_failed", {
          worker_id: runtimeIdentity.workerId,
          error: serializeError(error, {
            includeStack: shouldIncludeErrorStack(),
          }),
        });
      }
      return null;
    })
    .finally(() => {
      heartbeatInFlight = null;
    });
  return heartbeatInFlight;
}

workerLogger.info("worker_started", {
  worker_id: runtimeIdentity.workerId,
  runtime_name: AI_WORKER_RUNTIME_NAME,
  deployment_scope: AI_WORKER_DEPLOYMENT_SCOPE,
  release_sha: AI_WORKER_RELEASE_SHA || null,
  database_mode: configured.database ? "supabase" : "local_json",
  poll_interval_ms: AI_WORKER_POLL_MS,
  worker_stale_after_ms: AI_WORKER_STALE_MS,
  job_stale_after_ms: AI_JOB_STALE_MS,
  heartbeat_interval_ms: AI_WORKER_HEARTBEAT_MS,
  catalog_tasks_enabled: true,
  refund_retries_enabled: true,
  account_exports_enabled: true,
  account_deletions_enabled: true,
  alert_evaluation_interval_ms: ALERT_EVALUATION_INTERVAL_MS,
  alert_delivery_provider: alertDeliveryState.providerCode,
  alert_delivery_adapter_available: alertDeliveryState.adapterAvailable,
  alert_delivery_configured: alertDeliveryState.configured,
  run_once: runOnce,
});

await writeHeartbeat();
const heartbeatTimer = setInterval(() => {
  void writeHeartbeat();
}, AI_WORKER_HEARTBEAT_MS);

do {
  try {
    if (Date.now() >= nextRecoveryAt) {
      await Promise.all([
        recoverStaleDesignGenerationJobs(),
        recoverStaleCatalogTasks(),
      ]);
      nextRecoveryAt = Date.now() + AI_WORKER_RECOVERY_MS;
    }
    if (Date.now() >= nextAlertEvaluationAt) {
      nextAlertEvaluationAt = Date.now() + ALERT_EVALUATION_INTERVAL_MS;
      try {
        const evaluation = await evaluateSloAlertTransitionsForDelivery();
        if (evaluation.transitionCount > 0) {
          workerLogger.info("alert_transitions_enqueued", {
            worker_id:runtimeIdentity.workerId,
            deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
            transition_count:evaluation.transitionCount,
            slo_status:evaluation.status,
          });
        }
      } catch (error) {
        workerLogger.error("alert_evaluation_failed", {
          worker_id:runtimeIdentity.workerId,
          deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
          error:serializeError(error, {
            includeStack:shouldIncludeErrorStack(),
          }),
        });
      }
    }
    const generationResult = await processNextGenerationJob({
      onClaim: async job => {
        currentJobId = job.id;
        await writeHeartbeat();
      },
    });
    if (generationResult) {
      currentJobId = null;
      processedCount += 1;
      lastJobAt = new Date().toISOString();
      runtimeStatus = "online";
      await writeHeartbeat();
      workerLogger.info("generation_completed", {
        worker_id: runtimeIdentity.workerId,
        generation_id: generationResult.generationId || null,
        status: generationResult.status || "completed",
      });
    }
    const catalogResult = await processNextCatalogTask({
      workerId:runtimeIdentity.workerId,
    });
    if (catalogResult) {
      processedCount += 1;
      lastJobAt = new Date().toISOString();
      runtimeStatus = "online";
      await writeHeartbeat();
      workerLogger.info("catalog_task_chunk_completed", {
        worker_id:runtimeIdentity.workerId,
        catalog_task_id:catalogResult.taskId,
        status:catalogResult.status,
        processed_items:catalogResult.processedItems,
        total_items:catalogResult.totalItems,
      });
    }
    const refundResult = await processNextRefundRetry({
      workerId:runtimeIdentity.workerId,
    });
    if (refundResult) {
      processedCount += 1;
      lastJobAt = new Date().toISOString();
      runtimeStatus = "online";
      await writeHeartbeat();
      workerLogger.info("refund_retry_completed", {
        worker_id:runtimeIdentity.workerId,
        refund_id:refundResult.refundId,
        after_sale_id:refundResult.afterSaleId,
        attempt_count:refundResult.attemptCount,
        status:refundResult.status,
      });
    }
    const alertDeliveryResult = await processNextAlertDelivery({
      workerId:runtimeIdentity.workerId,
      adapterState:alertDeliveryState,
    });
    if (alertDeliveryResult) {
      processedCount += 1;
      lastJobAt = new Date().toISOString();
      runtimeStatus = alertDeliveryResult.status === "dead_letter"
        ? "degraded"
        : "online";
      await writeHeartbeat();
      workerLogger.info("alert_delivery_processed", {
        worker_id:runtimeIdentity.workerId,
        alert_delivery_job_id:alertDeliveryResult.jobId,
        alert_code:alertDeliveryResult.alertCode,
        attempt_count:alertDeliveryResult.attemptCount,
        status:alertDeliveryResult.status,
        error_code:alertDeliveryResult.errorCode || null,
      });
    }
    const accountExportResult=await processNextAccountExport({ workerId:runtimeIdentity.workerId });
    if (accountExportResult) {
      processedCount += 1;
      lastJobAt = new Date().toISOString();
      runtimeStatus = "online";
      await writeHeartbeat();
      workerLogger.info("account_export_completed", {
        worker_id:runtimeIdentity.workerId,
        account_export_job_id:accountExportResult.jobId,
        status:accountExportResult.status,
        size_bytes:accountExportResult.sizeBytes,
      });
    }
    const accountDeletionResult=await processNextAccountDeletion({ workerId:runtimeIdentity.workerId });
    if (accountDeletionResult) {
      processedCount += 1;
      lastJobAt = new Date().toISOString();
      runtimeStatus = "online";
      await writeHeartbeat();
      workerLogger.info("account_deletion_completed", {
        worker_id:runtimeIdentity.workerId,
        account_deletion_request_id:accountDeletionResult.requestId,
        status:accountDeletionResult.status,
      });
    }
    if (!generationResult && !catalogResult && !refundResult && !alertDeliveryResult && !accountExportResult && !accountDeletionResult && !runOnce) {
      await delay(AI_WORKER_POLL_MS);
    }
  } catch (error) {
    const failedJobId = currentJobId;
    currentJobId = null;
    failedCount += 1;
    lastErrorAt = new Date().toISOString();
    runtimeStatus = "degraded";
    await writeHeartbeat();
    workerLogger.error(error?.alertDeliveryJobId ? "alert_delivery_state_failed" : error?.accountDeletionRequestId ? "account_deletion_failed" : error?.accountExportJobId ? "account_export_failed" : error?.catalogTaskId ? "catalog_task_chunk_failed" : error?.refundId ? "refund_retry_failed" : "generation_failed", {
      worker_id: runtimeIdentity.workerId,
      generation_id: failedJobId,
      catalog_task_id:error?.catalogTaskId || null,
      refund_id:error?.refundId || null,
      alert_delivery_job_id:error?.alertDeliveryJobId || null,
      account_export_job_id:error?.accountExportJobId || null,
      account_deletion_request_id:error?.accountDeletionRequestId || null,
      error: serializeError(error, {
        includeStack: shouldIncludeErrorStack(),
      }),
    });
    if (!runOnce) await delay(AI_WORKER_POLL_MS);
  }
} while (!runOnce && !stopping);

clearInterval(heartbeatTimer);
currentJobId = null;
if (heartbeatInFlight) await heartbeatInFlight;
await writeHeartbeat("stopping");
workerLogger.info("worker_stopped", {
  worker_id: runtimeIdentity.workerId,
  processed_count: processedCount,
  failed_count: failedCount,
});
