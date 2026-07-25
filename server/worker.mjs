import {
  AI_JOB_STALE_MS,
  AI_WORKER_POLL_MS,
  AI_WORKER_RECOVERY_MS,
  configured,
} from "./config.mjs";
import {
  processNextGenerationJob,
  recoverStaleDesignGenerationJobs,
} from "./services/generation-worker.mjs";

const runOnce = process.argv.includes("--once");
let stopping = false;
let nextRecoveryAt = 0;

process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});

const delay = milliseconds => new Promise(resolve => {
  setTimeout(resolve, milliseconds);
});

console.log(
  `[atelier-worker] started; database: ${configured.database ? "Supabase" : "local JSON"}; poll: ${AI_WORKER_POLL_MS}ms; stale: ${AI_JOB_STALE_MS}ms`,
);

do {
  try {
    if (Date.now() >= nextRecoveryAt) {
      await recoverStaleDesignGenerationJobs();
      nextRecoveryAt = Date.now() + AI_WORKER_RECOVERY_MS;
    }
    const result = await processNextGenerationJob();
    if (result) {
      console.log(
        `[atelier-worker] generation ${result.generationId || "unknown"}: ${result.status || "completed"}`,
      );
    } else if (!runOnce) {
      await delay(AI_WORKER_POLL_MS);
    }
  } catch (error) {
    console.error("[atelier-worker] generation failed:", error);
    if (!runOnce) await delay(AI_WORKER_POLL_MS);
  }
} while (!runOnce && !stopping);

console.log("[atelier-worker] stopped");
