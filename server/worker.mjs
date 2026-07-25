import {
  AI_JOB_STALE_MS,
  AI_WORKER_HEARTBEAT_MS,
  AI_WORKER_POLL_MS,
  AI_WORKER_RECOVERY_MS,
  AI_WORKER_RELEASE_SHA,
  AI_WORKER_RUNTIME_NAME,
  configured,
} from "./config.mjs";
import {
  processNextGenerationJob,
  recoverStaleDesignGenerationJobs,
} from "./services/generation-worker.mjs";
import {
  createWorkerRuntimeIdentity,
  recordWorkerHeartbeat,
} from "./services/operations.mjs";

const runOnce = process.argv.includes("--once");
let stopping = false;
let nextRecoveryAt = 0;
let currentJobId = null;
let processedCount = 0;
let failedCount = 0;
let lastJobAt = null;
let lastErrorAt = null;
let runtimeStatus = "online";
let heartbeatInFlight = null;
let lastHeartbeatErrorLogAt = 0;
const runtimeIdentity = createWorkerRuntimeIdentity(AI_WORKER_RUNTIME_NAME);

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
        console.error("[atelier-worker] heartbeat failed:", error);
      }
      return null;
    })
    .finally(() => {
      heartbeatInFlight = null;
    });
  return heartbeatInFlight;
}

console.log(
  `[atelier-worker] started; database: ${configured.database ? "Supabase" : "local JSON"}; poll: ${AI_WORKER_POLL_MS}ms; stale: ${AI_JOB_STALE_MS}ms; heartbeat: ${AI_WORKER_HEARTBEAT_MS}ms`,
);

await writeHeartbeat();
const heartbeatTimer = setInterval(() => {
  void writeHeartbeat();
}, AI_WORKER_HEARTBEAT_MS);

do {
  try {
    if (Date.now() >= nextRecoveryAt) {
      await recoverStaleDesignGenerationJobs();
      nextRecoveryAt = Date.now() + AI_WORKER_RECOVERY_MS;
    }
    const result = await processNextGenerationJob({
      onClaim: async job => {
        currentJobId = job.id;
        await writeHeartbeat();
      },
    });
    if (result) {
      currentJobId = null;
      processedCount += 1;
      lastJobAt = new Date().toISOString();
      runtimeStatus = "online";
      await writeHeartbeat();
      console.log(
        `[atelier-worker] generation ${result.generationId || "unknown"}: ${result.status || "completed"}`,
      );
    } else if (!runOnce) {
      await delay(AI_WORKER_POLL_MS);
    }
  } catch (error) {
    currentJobId = null;
    failedCount += 1;
    lastErrorAt = new Date().toISOString();
    runtimeStatus = "degraded";
    await writeHeartbeat();
    console.error("[atelier-worker] generation failed:", error);
    if (!runOnce) await delay(AI_WORKER_POLL_MS);
  }
} while (!runOnce && !stopping);

clearInterval(heartbeatTimer);
currentJobId = null;
if (heartbeatInFlight) await heartbeatInFlight;
await writeHeartbeat("stopping");
console.log("[atelier-worker] stopped");
