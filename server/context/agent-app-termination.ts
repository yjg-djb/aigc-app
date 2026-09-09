import { agentAppObject, type AppAgentKind } from "./agent-app-task.ts";
import { privateResultId } from "./ai-private-result.ts";

export interface AgentAppTermination {
  readonly generationId: string;
  readonly reason: "user_cancelled" | "dispatch_expired";
  readonly resolvedAt: string;
  readonly releasedCredits: number;
}
export interface AgentAppTerminationRepository {
  cancel(userId: string, generationId: string, idempotencyKey: string): Promise<{ readonly resolution: AgentAppTermination; readonly replayed: boolean }>;
  expireDue(agent: AppAgentKind, scopeHash: string, signal: AbortSignal): Promise<number>;
}
export function captureAgentAppCancellation(body: unknown): string {
  return privateResultId(agentAppObject(body, ["idempotencyKey"]).idempotencyKey);
}
