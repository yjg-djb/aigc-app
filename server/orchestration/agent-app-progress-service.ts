import { agentAppError, type AgentAppTaskObservation, type AgentAppTaskRepository } from "../context/agent-app-task.ts";
import type { AgentAppProgressView, AgentProgressLanes, ProgressReadCode, RuntimeTaskProgress } from "../context/agent-app-progress.ts";
import { privateResultId } from "../context/ai-private-result.ts";

function readFailure(error: unknown): ProgressReadCode {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  if (code === "AI_ENGINE_TASK_NOT_FOUND") return "AI_AGENT_PROGRESS_NOT_FOUND";
  if (code === "AI_ENGINE_TIMEOUT") return "AI_AGENT_PROGRESS_TIMEOUT";
  if (code === "AI_AGENT_PROGRESS_INVALID_RESPONSE" || code === "AI_ENGINE_INVALID_RESPONSE" || code === "AI_ENGINE_RESPONSE_TOO_LARGE") return "AI_AGENT_PROGRESS_INVALID_RESPONSE";
  return "AI_AGENT_PROGRESS_READ_FAILED";
}
function sameBinding(first: AgentAppTaskObservation, next: AgentAppTaskObservation): boolean {
  return first.item.agent === next.item.agent && first.binding !== null && next.binding !== null
    && first.binding.taskId === next.binding.taskId && first.binding.scopeHash === next.binding.scopeHash
    && first.binding.userId === next.binding.userId && first.binding.projectId === next.binding.projectId;
}
function view(snapshot: AgentAppTaskObservation, runtime: AgentAppProgressView["runtime"]): AgentAppProgressView {
  const item = snapshot.item;
  const state = item.state === "completed" ? "authorized" : item.state === "delivering" ? "publishing"
    : item.state === "unavailable" ? "unavailable" : ["failed", "cancelled", "needs_review"].includes(item.state) ? "not_delivered" : "pending";
  return { version: 1, id: item.id, agent: item.agent, projectId: item.projectId,
    admittedAt: snapshot.admittedAt, observedAt: snapshot.observedAt,
    task: { state: item.state, reason: item.reason, submissionState: item.submissionState, updatedAt: item.updatedAt },
    billingState: item.billing.state, delivery: { state, authorizedAssetCount: item.assets.length }, runtime };
}
export function createAgentAppProgressService(repository: Pick<AgentAppTaskRepository, "observe">, lanes?: AgentProgressLanes) {
  async function owned(userId: string, id: string) {
    const value = await repository.observe(userId, id);
    if (!value) throw agentAppError("AI_AGENT_APP_TASK_NOT_FOUND", 404);
    return value;
  }
  return { async get(user: string, id: string, signal: AbortSignal): Promise<AgentAppProgressView> {
    signal.throwIfAborted();
    const userId = privateResultId(user), generationId = privateResultId(id);
    const first = await owned(userId, generationId); signal.throwIfAborted();
    if (!first.binding) return view(first, first.item.submissionState === "bound"
      ? { availability: "unavailable", code: "AI_AGENT_PROGRESS_BINDING_MISMATCH", progress: null }
      : { availability: "not_bound", code: null, progress: null });
    const lane = lanes?.[first.item.agent];
    if (!lane) return view(first, { availability: "unavailable", code: "AI_AGENT_PROGRESS_NOT_CONFIGURED", progress: null });
    if (lane.scopeHash !== first.binding.scopeHash) return view(first, { availability: "unavailable", code: "AI_AGENT_PROGRESS_SCOPE_MISMATCH", progress: null });
    let progress: RuntimeTaskProgress | null = null, code: ProgressReadCode | null = null;
    try { progress = await lane.read(first.binding, signal); }
    catch (error) { signal.throwIfAborted(); code = readFailure(error); }
    signal.throwIfAborted();
    // Network time may cross revocation, account suspension, or publication. Re-read
    // authoritative App state; an old runtime response cannot restore stale delivery.
    const latest = await owned(userId, generationId); signal.throwIfAborted();
    if (!sameBinding(first, latest)) return view(latest, { availability: "unavailable", code: "AI_AGENT_PROGRESS_BINDING_CHANGED", progress: null });
    if (progress && progress.taskId !== latest.binding!.taskId) { progress = null; code = "AI_AGENT_PROGRESS_INVALID_RESPONSE"; }
    if (progress && latest.item.taskVersion !== null && progress.taskVersion < latest.item.taskVersion) {
      progress = null; code = "AI_AGENT_PROGRESS_STALE";
    }
    return view(latest, { availability: progress ? "available" : "unavailable", code, progress });
  } };
}
