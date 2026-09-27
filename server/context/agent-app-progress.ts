import { agentAppError, type AgentAppTaskObservation, type AgentAppTaskView, type AppAgentKind } from "./agent-app-task.ts";
import { privateResultId } from "./ai-private-result.ts";
import { requireJsonTree } from "./creative-agent-task.ts";

export interface RuntimeModelStage {
  readonly id: string; readonly capability: "image" | "vision";
  readonly assetKind: "design" | "model_display" | "scene" | "poster" | null;
  readonly generationVariant: "initial" | "refine-1" | "refine-2" | null;
  readonly assetIndex: number | null;
  readonly state: "open" | "completed" | "failed" | "unfinished";
  readonly startedAt: string; readonly finishedAt: string | null; readonly durationMs: number | null;
}
export interface RuntimeTaskProgress {
  readonly taskId: string; readonly taskVersion: number;
  readonly state: "queued" | "running" | "completed" | "failed";
  readonly observedAt: string; readonly createdAt: string; readonly finishedAt: string | null;
  readonly elapsedMs: number; readonly lastSequence: number; readonly modelStages: readonly RuntimeModelStage[];
}
export interface AgentRuntimeProgressPort {
  readonly scopeHash: string;
  read(binding: NonNullable<AgentAppTaskObservation["binding"]>, signal: AbortSignal): Promise<RuntimeTaskProgress>;
}
export type AgentProgressLanes = Readonly<Record<AppAgentKind, AgentRuntimeProgressPort>>;
export type ProgressReadCode = "AI_AGENT_PROGRESS_NOT_CONFIGURED" | "AI_AGENT_PROGRESS_SCOPE_MISMATCH"
  | "AI_AGENT_PROGRESS_BINDING_CHANGED" | "AI_AGENT_PROGRESS_BINDING_MISMATCH" | "AI_AGENT_PROGRESS_STALE" | "AI_AGENT_PROGRESS_INVALID_RESPONSE" | "AI_AGENT_PROGRESS_READ_FAILED"
  | "AI_AGENT_PROGRESS_NOT_FOUND" | "AI_AGENT_PROGRESS_TIMEOUT";
export interface AgentAppProgressView {
  readonly version: 1; readonly id: string; readonly agent: AppAgentKind; readonly projectId: string;
  readonly admittedAt: string; readonly observedAt: string;
  readonly task: Pick<AgentAppTaskView, "state" | "reason" | "submissionState" | "updatedAt">;
  readonly billingState: AgentAppTaskView["billing"]["state"];
  /** Database authorization metadata, not proof that the client has fetched the bytes. */
  readonly delivery: { readonly state: "pending" | "publishing" | "authorized" | "unavailable" | "not_delivered"; readonly authorizedAssetCount: number };
  readonly runtime: { readonly availability: "available" | "not_bound" | "unavailable";
    readonly code: ProgressReadCode | null; readonly progress: RuntimeTaskProgress | null };
}
const invalid = () => agentAppError("AI_AGENT_PROGRESS_INVALID_RESPONSE", 502);
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) throw invalid();
  return value as Record<string, unknown>;
}
function choice<const T extends readonly string[]>(value: unknown, values: T): T[number] {
  if (typeof value !== "string" || !values.includes(value)) throw invalid();
  return value as T[number];
}
function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw invalid();
  return value;
}
function stamp(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+]00:00)$/u.test(value)
    || !Number.isFinite(Date.parse(value))) throw invalid();
  return new Date(value).toISOString();
}
/** Accept exactly the safe v1 Python projection, never its task/result response. */
export function captureRuntimeProgress(value: unknown, expectedTaskId: string): RuntimeTaskProgress {
  try {
    requireJsonTree(value);
    const row = object(value, ["protocol_version", "task_id", "task_version", "runtime_status", "observed_at", "created_at", "finished_at", "elapsed_ms", "last_sequence", "model_stages"]);
    if (row.protocol_version !== 1 || privateResultId(row.task_id) !== expectedTaskId || !Array.isArray(row.model_stages) || row.model_stages.length > 64) throw invalid();
    const state = choice(row.runtime_status, ["queued", "running", "completed", "failed"]);
    const terminal = state === "completed" || state === "failed";
    if (terminal !== (row.finished_at !== null)) throw invalid();
    const ids = new Set<string>();
    const modelStages = row.model_stages.map(value => {
      const stage = object(value, ["stage_id", "capability", "asset_kind", "generation_variant", "asset_index", "duration_ms", "state", "started_at", "finished_at"]);
      const id = privateResultId(stage.stage_id);
      if (ids.has(id)) throw invalid(); ids.add(id);
      const state = choice(stage.state, ["open", "completed", "failed", "unfinished"]);
      const ended = state === "completed" || state === "failed";
      if (ended !== (stage.finished_at !== null) || ended !== (stage.duration_ms !== null)
        || terminal && state === "open" || !terminal && state === "unfinished") throw invalid();
      return Object.freeze({ id, state, capability: choice(stage.capability, ["image", "vision"]),
        assetKind: stage.asset_kind === null ? null : choice(stage.asset_kind, ["design", "model_display", "scene", "poster"]),
        generationVariant: stage.generation_variant === null ? null : choice(stage.generation_variant, ["initial", "refine-1", "refine-2"]),
        assetIndex: stage.asset_index === null ? null : integer(stage.asset_index, 0, 3),
        durationMs: stage.duration_ms === null ? null : integer(stage.duration_ms),
        startedAt: stamp(stage.started_at), finishedAt: stage.finished_at === null ? null : stamp(stage.finished_at) });
    });
    if (state === "queued" && modelStages.length) throw invalid();
    return Object.freeze({ taskId: expectedTaskId, taskVersion: integer(row.task_version, 1), state,
      observedAt: stamp(row.observed_at), createdAt: stamp(row.created_at), finishedAt: row.finished_at === null ? null : stamp(row.finished_at),
      elapsedMs: integer(row.elapsed_ms), lastSequence: integer(row.last_sequence, modelStages.length), modelStages: Object.freeze(modelStages) });
  } catch { throw invalid(); }
}
