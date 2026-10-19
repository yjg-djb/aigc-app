import { array, choice, integer, invalid, nullable, record, uuid } from "./validation.ts";

/** One paid model step of a running task, as the server's progress view reports it (no prompt or image). */
export interface AgentProgressStage {
  readonly capability: "image" | "vision";
  readonly assetKind: "design" | "model_display" | "scene" | "poster" | null;
  readonly generationVariant: "initial" | "refine-1" | "refine-2" | null;
  readonly assetIndex: number | null;
  readonly state: "open" | "completed" | "failed" | "unfinished";
}
export interface AgentTaskProgress {
  readonly id: string;
  readonly runtimeState: "queued" | "running" | "completed" | "failed" | null;
  readonly elapsedMs: number | null;
  readonly stages: readonly AgentProgressStage[];
}

const VIEW = ["version", "id", "agent", "projectId", "admittedAt", "observedAt", "task", "billingState", "delivery", "runtime"];
const RUNTIME = ["taskId", "taskVersion", "state", "observedAt", "createdAt", "finishedAt", "elapsedMs", "lastSequence", "modelStages"];
const STAGE = ["id", "state", "capability", "assetKind", "generationVariant", "assetIndex", "durationMs", "startedAt", "finishedAt"];

/** GET /api/ai/agent-tasks/:id/progress, reduced to what the canvas status line shows. */
export function decodeProgress(value: unknown, expectedId: string): AgentTaskProgress {
  const raw = record(value, VIEW);
  if (raw.version !== 1 || uuid(raw.id) !== expectedId) return invalid("AI_AGENT_APP_TASK_MISMATCH");
  const runtime = record(raw.runtime, ["availability", "code", "progress"]);
  choice(runtime.availability, ["available", "not_bound", "unavailable"]);
  if (runtime.progress === null) return Object.freeze({ id: expectedId, runtimeState: null, elapsedMs: null, stages: Object.freeze([]) });
  const progress = record(runtime.progress, RUNTIME);
  const stages = array(progress.modelStages, 64).map(item => {
    const stage = record(item, STAGE);
    return Object.freeze({
      capability: choice(stage.capability, ["image", "vision"]),
      assetKind: nullable(stage.assetKind, kind => choice(kind, ["design", "model_display", "scene", "poster"])),
      generationVariant: nullable(stage.generationVariant, variant => choice(variant, ["initial", "refine-1", "refine-2"])),
      assetIndex: nullable(stage.assetIndex, index => integer(index, 0, 3)),
      state: choice(stage.state, ["open", "completed", "failed", "unfinished"]),
    });
  });
  return Object.freeze({ id: expectedId, runtimeState: choice(progress.state, ["queued", "running", "completed", "failed"]),
    elapsedMs: integer(progress.elapsedMs, 0), stages: Object.freeze(stages) });
}
