import { createHash } from "node:crypto";
import { aiGenerationError, type GenerationAttemptFence, type GenerationJob } from "./ai-generation.ts";
import { captureCreativeAgentDesignInput } from "./creative-agent-design.ts";
import { requireJsonTree } from "./creative-agent-task.ts";
import { captureDisplayIntent, type DisplayAgentIntent } from "./display-agent-submission.ts";
import { privateResultId } from "./ai-private-result.ts";
import { requireAgentScope } from "./creative-agent-submission.ts";
import { isTryOnIntent, type DisplaySourceProof, type TryOnIntent } from "./display-try-on.ts";

export type AppAgentKind = "creative" | "display";
export type AgentUndeliveredPolicy = "hold_for_review_v1" | "release_undelivered_v1";
export const agentAppError = (code = "AI_AGENT_APP_INPUT_INVALID", status = 400) => aiGenerationError("Agent 任务需要刷新后核对", status, code);
export interface AgentAppCommand {
  readonly id: string; readonly agent: AppAgentKind; readonly projectId: string; readonly expectedPriceVersion: string;
  readonly input: Readonly<Record<string, unknown>>; readonly fingerprint: string;
}
export interface AgentAppPolicy {
  readonly scopeHash: string; readonly provider: string; readonly model: string;
  readonly priceVersion: string; readonly credits: number; readonly dispatchTtlSeconds: number;
  readonly undeliveredPolicy: AgentUndeliveredPolicy;
}
export interface AgentAppClaim {
  readonly agent: AppAgentKind; readonly scopeHash: string; readonly job: GenerationJob; readonly fence: GenerationAttemptFence;
}
export interface AgentAppTaskView {
  readonly id: string; readonly agent: AppAgentKind; readonly projectId: string;
  readonly state: "queued" | "processing" | "delivering" | "needs_review" | "completed" | "unavailable" | "cancelled" | "failed";
  readonly dispatchExpiresAt: string | null; readonly canCancel: boolean;
  readonly reason: string | null; readonly submissionState: string | null;
  readonly taskVersion: number | null; readonly updatedAt: string;
  readonly billing: { readonly funding?: { readonly source: "daily" | "purchase" | "credits"; readonly reservedCredits: number; readonly chargedCredits: number }; readonly failurePolicy?: "delivered"; readonly credits: number; readonly priceVersion: string; readonly state: "reserved" | "charged" | "released"; readonly undeliveredPolicy: AgentUndeliveredPolicy };
  readonly assets: readonly { readonly id: string; readonly kind: string; readonly contentPath: string; readonly expiresAt: string }[];
  readonly design: { readonly taskId: string; readonly taskVersion: number; readonly identitySha256: string } | null;
  readonly tryOn?: Pick<TryOnIntent, "modelId" | "items" | "scene">;
}
export interface AgentAppTaskObservation {
  readonly item: AgentAppTaskView; readonly admittedAt: string; readonly observedAt: string;
  readonly binding: { readonly userId: string; readonly projectId: string; readonly taskId: string; readonly scopeHash: string } | null;
}
export interface AgentAppTaskRepository {
  observe(userId: string, id: string): Promise<AgentAppTaskObservation | null>;
  displaySource(userId: string, id: string): Promise<AgentDisplaySource | null>;
  admit(userId: string, command: AgentAppCommand, policy: AgentAppPolicy, sourceProof?: readonly DisplaySourceProof[], requireDraft?: boolean): Promise<{ readonly id: string; readonly replayed: boolean }>;
  find(userId: string, id: string): Promise<AgentAppTaskView | null>;
  list(userId: string, projectId: string): Promise<readonly AgentAppTaskView[]>;
  history(userId: string, query: AgentAppHistoryQuery): Promise<AgentAppHistoryPage>;
  claim(agent: AppAgentKind, scopeHash: string, workerId: string, leaseSeconds: number): Promise<AgentAppClaim | null>;
  claimedTerminalState?(claim: AgentAppClaim): Promise<"cancelled" | "failed" | null>;
  defer(claim: AgentAppClaim, reason: string | null, seconds: number): Promise<void>;
}
/** Read separately: adding fields to TaskView would break installed strict decoders. */
export interface AgentDisplaySource {
  readonly id: string; readonly projectId: string; readonly workId: string;
  readonly design: NonNullable<AgentAppTaskView["design"]>;
  readonly modelId: string | null; readonly scene: string;
  readonly vehicle?: Readonly<{id:string;sha256:string;revision:string}>;
}
export interface AgentAppHistoryQuery { readonly projectId?: string; readonly after?: string; readonly creative?: "confirmed" }
export interface AgentAppHistoryPage { readonly items: readonly AgentAppTaskView[]; readonly nextAfter: string | null }
export const AGENT_HISTORY_PAGE_SIZE = 50;
export function captureAgentAppHistoryQuery(value: unknown): AgentAppHistoryQuery {
  const query = agentAppObject(value, ["projectId", "after", "creative"]);
  if (query.creative !== undefined && query.creative !== "confirmed") throw agentAppError();
  return Object.freeze({ ...(query.projectId === undefined ? {} : { projectId: privateResultId(query.projectId) }),
    ...(query.after === undefined ? {} : { after: privateResultId(query.after) }),
    ...(query.creative === undefined ? {} : { creative: "confirmed" as const }) });
}
export function agentAppObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  requireJsonTree(value);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw agentAppError();
  return value as Record<string, unknown>;
}
export function captureAgentAppCommand(agent: AppAgentKind, value: unknown): AgentAppCommand {
  if (agent !== "creative" && agent !== "display") throw agentAppError();
  const body = agentAppObject(value, ["idempotencyKey", "expectedPriceVersion", "input"]);
  const id = privateResultId(body.idempotencyKey);
  if (typeof body.expectedPriceVersion !== "string" || !/^[A-Za-z0-9._-]{1,100}$/u.test(body.expectedPriceVersion)) throw agentAppError();
  let input: Readonly<Record<string, unknown>>, projectId: string;
  if (agent === "creative") {
    const raw = agentAppObject(body.input, ["projectId", "requestText", "productType", "constraints"]);
    const command = captureCreativeAgentDesignInput({ ...raw, idempotencyKey: id });
    projectId = privateResultId(command.project_id); input = Object.freeze({ creative_agent: command });
  } else {
    const raw = agentAppObject(body.input, isTryOnIntent(body.input) ? ["projectId", "mode", "modelId", "items", "scene"] : ["projectId", "selection", "modelId", "vehicle"]);
    if(!isTryOnIntent(raw))agentAppObject(raw.selection, ["confirmationId", "sourceTaskId", "sourceTaskVersion", "identityFingerprintSha256", "outputs", "scene", "headline"]);
    const intent = captureDisplayIntent(raw as unknown as DisplayAgentIntent);
    projectId = intent.projectId; input = Object.freeze({ display_agent: intent });
  }
  const fingerprint = createHash("sha256").update(JSON.stringify([agent, projectId, body.expectedPriceVersion, input])).digest("hex");
  return Object.freeze({ id, agent, projectId, expectedPriceVersion: body.expectedPriceVersion, input, fingerprint });
}
export function captureAgentAppPolicy(value: AgentAppPolicy): AgentAppPolicy {
  if (!value || !Number.isSafeInteger(value.credits) || value.credits < 1 || value.credits > 10000
    || !Number.isSafeInteger(value.dispatchTtlSeconds) || value.dispatchTtlSeconds < 60 || value.dispatchTtlSeconds > 86400
    || !["hold_for_review_v1", "release_undelivered_v1"].includes(value.undeliveredPolicy)
    || [value.provider, value.model, value.priceVersion].some(text => typeof text !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/u.test(text))) throw agentAppError("AI_AGENT_APP_POLICY_INVALID", 500);
  return Object.freeze({ scopeHash: requireAgentScope(value.scopeHash), provider: value.provider, model: value.model, priceVersion: value.priceVersion, credits: value.credits, dispatchTtlSeconds: value.dispatchTtlSeconds, undeliveredPolicy: value.undeliveredPolicy });
}
