import { agentAppError, type AppAgentKind } from "../context/agent-app-task.ts";
import { captureRuntimeProgress, type AgentRuntimeProgressPort } from "../context/agent-app-progress.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { requireAgentScope } from "../context/creative-agent-submission.ts";
import { createCreativeAgentRequest } from "./creative-agent-http.ts";

/** Uses the existing configured origin/token. Never accepts a URL or task id from App input. */
export function createAgentRuntimeProgressReader(options: {
  readonly agent: AppAgentKind; readonly baseUrl: string; readonly token: string;
  readonly scopeHash: string; readonly timeoutMs: number; readonly fetcher?: typeof fetch;
}): AgentRuntimeProgressPort {
  const base = new URL(options.baseUrl), scopeHash = requireAgentScope(options.scopeHash);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash
    || options.token.length < 32 || !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 60000)
    throw agentAppError("AI_AGENT_PROGRESS_CONFIGURATION_INVALID", 500);
  const request = createCreativeAgentRequest({ baseUrl: base.toString().replace(/\/$/u, ""), token: options.token,
    timeoutMs: Math.min(options.timeoutMs, 5000), fetcher: options.fetcher ?? fetch });
  return { scopeHash, async read(binding, signal) {
    signal.throwIfAborted();
    if (binding.scopeHash !== scopeHash) throw agentAppError("AI_AGENT_PROGRESS_SCOPE_MISMATCH", 409);
    const taskId = privateResultId(binding.taskId), userId = privateResultId(binding.userId), projectId = privateResultId(binding.projectId);
    const path = options.agent === "creative" ? "tasks" : "presentations";
    const value = await request(`/${path}/${taskId}/progress?${new URLSearchParams({ user_id: userId, project_id: projectId })}`,
      { method: "GET", signal, cache: "no-store" });
    signal.throwIfAborted();
    return captureRuntimeProgress(value, taskId);
  } };
}
