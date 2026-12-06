import { randomUUID } from "node:crypto";
import { assessGenerationSafety, requireAiWorkerId } from "../context/ai-generation.ts";
import { agentAppError, type AgentAppClaim, type AgentAppTaskRepository, type AppAgentKind } from "../context/agent-app-task.ts";
import { requireAgentScope } from "../context/creative-agent-submission.ts";
import type { AgentAppTerminationRepository } from "../context/agent-app-termination.ts";

export interface AgentAppExecutionLane {
  readonly scopeHash: string;
  execute(claim: AgentAppClaim, signal: AbortSignal): Promise<"pending" | "completed" | "receipt_pending" | "upstream_failed">;
}
/** One bounded pass per agent. No generic fail/requeue/settlement path. */
export function createAgentAppTaskWorker(repository: AgentAppTaskRepository, lanes: Readonly<Record<AppAgentKind, AgentAppExecutionLane>>, worker: string, termination: AgentAppTerminationRepository) {
  const name = requireAiWorkerId(worker), captured = { creative: { scopeHash: requireAgentScope(lanes.creative.scopeHash), execute: lanes.creative.execute }, display: { scopeHash: requireAgentScope(lanes.display.scopeHash), execute: lanes.display.execute } };
  let running = false;
  async function terminalState(claim: AgentAppClaim) {
    return repository.claimedTerminalState
      ? repository.claimedTerminalState(claim)
      : (await repository.find(claim.job.user_id, claim.job.id))?.state;
  }
  async function tick(kind: AppAgentKind, signal: AbortSignal) {
    signal.throwIfAborted();
    await termination.expireDue(kind, captured[kind].scopeHash, signal);
    // A fresh lease owner prevents a late operation from regaining authority on the next pass.
    const claim = await repository.claim(kind, captured[kind].scopeHash, `${name.slice(0,40)}:${randomUUID()}`, 300);
    if (!claim) return { agent: kind, state: "idle" as const };
    try {
      signal.throwIfAborted();
      if (claim.agent !== kind || claim.scopeHash !== captured[kind].scopeHash) throw agentAppError("AI_AGENT_APP_ROUTE_CONFLICT", 409);
      if (assessGenerationSafety(claim.job.input).decision !== "allow") {
        await repository.defer(claim, "AI_AGENT_INPUT_REVIEW_REQUIRED", 300); return { agent: kind, state: "needs_review" as const };
      }
      const outcome = await captured[kind].execute(claim, signal);
      const terminal = await terminalState(claim);
      if (terminal === "cancelled" || terminal === "failed") return { agent: kind, state: terminal };
      await repository.defer(claim, outcome === "receipt_pending" ? "AI_AGENT_RECEIPT_PENDING" : outcome === "upstream_failed" ? "AI_AGENT_UPSTREAM_FAILED" : null, 5);
      return { agent: kind, state: outcome };
    } catch (cause) {
      const terminal = await terminalState(claim);
      if (terminal === "cancelled" || terminal === "failed") return { agent: kind, state: terminal };
      const metadata = claim.job.status === "completed" || cause && typeof cause === "object" && "code" in cause && cause.code === "AI_AGENT_DESIGN_METADATA_REQUIRED";
      const contentReview = cause && typeof cause === "object" && "code" in cause && cause.code === "AI_AGENT_PRIVATE_REVIEW_REQUIRED";
      try { await repository.defer(claim, contentReview ? "AI_AGENT_CONTENT_REVIEW_REQUIRED" : metadata ? "AI_AGENT_DESIGN_METADATA_REQUIRED" : "AI_AGENT_EXECUTION_RECOVERY_REQUIRED", 30); }
      catch (recording) { throw new AggregateError([cause, recording], "Agent execution and recovery recording failed", { cause: recording }); }
      throw cause;
    }
  }
  return { async runOnce(signal = new AbortController().signal) {
    if (running) throw agentAppError("AI_AGENT_APP_WORKER_BUSY", 409);
    running = true;
    try {
      const results = await Promise.allSettled([tick("creative", signal), tick("display", signal)]);
      const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failures.length) throw new AggregateError(failures.map(result => result.reason), "Agent lanes incomplete");
      return results.map(result => { if (result.status !== "fulfilled") throw agentAppError(); return result.value; });
    } finally { running = false; }
  } };
}
