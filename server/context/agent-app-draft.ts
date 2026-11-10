import { agentAppError, agentAppObject, captureAgentAppCommand, type AgentAppPolicy, type AppAgentKind } from "./agent-app-task.ts";
import { privateResultId } from "./ai-private-result.ts";

export interface AgentAppDraft {
  readonly command: { readonly version: 1; readonly accountId: string; readonly agent: AppAgentKind;
    readonly terms: Pick<AgentAppPolicy, "priceVersion" | "credits" | "dispatchTtlSeconds" | "undeliveredPolicy">;
    readonly body: Readonly<Record<string, unknown>> };
  readonly createdAt: string;
  readonly expiresAt: string;
}
export interface AgentAppDraftRepository {
  session(userId: string): Promise<{ accountId: string }>;
  save(userId: string, draft: AgentAppDraft["command"], fingerprint: string): Promise<AgentAppDraft>;
  get(userId: string, id: string): Promise<AgentAppDraft>;
  list(userId: string, after?: string): Promise<{ items: readonly AgentAppDraft[]; nextAfter: string | null }>;
  retireUnadmitted(userId: string, id: string): Promise<"retired" | "admitted" | "unchanged">;
  prune(): Promise<number>;
}
/** Capture the public command, never provider configuration or an account from the body. */
export function captureAgentDraft(userId: string, value: unknown, policies: Readonly<Record<AppAgentKind, AgentAppDraft["command"]["terms"]>>) {
  const raw = agentAppObject(value, ["version", "accountId", "agent", "terms", "body"]);
  if (raw.version !== 1 || raw.accountId !== privateResultId(userId) || raw.agent !== "creative" && raw.agent !== "display") throw agentAppError();
  const captured = captureAgentAppCommand(raw.agent, raw.body);
  const terms = agentAppObject(raw.terms, ["priceVersion", "credits", "dispatchTtlSeconds", "undeliveredPolicy"]);
  const policy = policies[raw.agent];
  if (captured.expectedPriceVersion !== policy.priceVersion || Object.entries(policy).some(([key, value]) => terms[key] !== value))
    throw agentAppError("AI_AGENT_APP_PRICE_CHANGED", 409);
  return { fingerprint: captured.fingerprint, command: { version: 1 as const, accountId: userId, agent: captured.agent,
    terms: { ...policy }, body: JSON.parse(JSON.stringify(raw.body)) as Record<string, unknown> } };
}
