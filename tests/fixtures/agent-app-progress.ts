import { randomUUID } from "node:crypto";

export function runtimeProgressWire(taskId: string, state = "completed") {
  const created = "2026-09-27T01:00:00.123456Z", finished = "2026-09-27T01:00:03.123456Z";
  const terminal = state === "completed" || state === "failed";
  return { protocol_version: 1, task_id: taskId, task_version: terminal ? 3 : 2, runtime_status: state,
    observed_at: finished, created_at: created, finished_at: terminal ? finished : null,
    elapsed_ms: 3000, last_sequence: 8, model_stages: [
      { stage_id: randomUUID(), capability: "image", asset_kind: "design", generation_variant: "initial", asset_index: 0,
        duration_ms: 1500, state: "completed", started_at: created, finished_at: finished },
      { stage_id: randomUUID(), capability: "vision", asset_kind: "design", generation_variant: "initial", asset_index: 0,
        duration_ms: terminal ? 900 : null, state: terminal ? "completed" : "open", started_at: created, finished_at: terminal ? finished : null },
    ] };
}
