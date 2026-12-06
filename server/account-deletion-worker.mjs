import { startIsolatedDeletionWorker } from "./candidates/account-deletion-isolated-worker.ts";

// This entrypoint never starts an HTTP listener or reads the Web application's credential configuration.
let stopping;
let requested = false;
let runtime;
function stop(failed) {
  if (failed) process.exitCode = 1;
  requested = true;
  if (runtime && !stopping) stopping = runtime.stop().catch(() => {process.exitCode=1;});
  return stopping;
}
process.once("SIGTERM", () => {void stop(false);});
process.once("SIGINT", () => {void stop(false);});
try {
  runtime = await startIsolatedDeletionWorker(process.env, event => {
    console.log(JSON.stringify({code:event.code,requestId:event.requestId,
      ...(event.code==="ACCOUNT_DELETION_FAILED"?{reason:event.reason}:{})}));
  }, () => { void stop(true); });
  if (requested) await stop(false);
  else console.log(JSON.stringify({code:"ACCOUNT_DELETION_WORKER_STARTED"}));
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  console.error(JSON.stringify({code:/^(DELETION|ACCOUNT_DELETION)_[A-Z0-9_]+$/u.test(message)?message:"DELETION_WORKER_STARTUP_FAILED"}));
  process.exitCode=1;
}
