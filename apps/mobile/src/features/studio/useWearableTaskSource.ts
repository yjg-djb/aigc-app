import { useEffect, useState } from "react";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { agentWorkspaceError } from "../agents/useAgentWorkspace.ts";
import type { TaskReference, WearableInput, WearableSourceItem } from "../../shared/ai/agentClient/index.ts";

type State = { readonly key: string; readonly status: "none" | "loading" | "legacy" | "wearable" | "error";
  readonly intent: WearableInput | null; readonly item: WearableSourceItem | null; readonly error: string | null };
/** Classify an opened display task before either restoration path consumes it. */
export function useWearableTaskSource(client: AgentWorkspaceClient | null, binding: string, source: TaskReference | undefined,
  availability: "loading" | "available" | "legacy" | "error") {
  const key = `${binding}:${source?.agent ?? ""}:${source?.id ?? ""}:${availability}`;
  const [stored, setStored] = useState<State>({ key: "", status: "none", intent: null, item: null, error: null });
  const [revision, setRevision] = useState(0);
  const fallback: State = { key, status: source ? availability === "legacy" ? "legacy" : "loading" : "none", intent: null, item: null, error: null };
  const state = stored.key === key ? stored : fallback;
  useEffect(() => {
    if (!client || !source || availability !== "available") return;
    let active = true; const controller = new AbortController();
    const read = source.agent === "display" ? client.wearableTaskSource(source, controller.signal).then(value => ({ intent: value.intent, item: null }))
      : client.wearableSource("work", source.id, controller.signal).then(item => ({ intent: null, item }));
    void read.then(value => {
      if (active) setStored({ key, status: "wearable", ...value, error: null });
    }, error => {
      if (!active) return;
      const value = error && typeof error === "object" ? error as { status?: unknown; code?: unknown } : {};
      const legacy = value.status === 404 && source.agent === "display"
        || source.agent === "creative" && value.code === "AI_TRY_ON_SLOT_UNAVAILABLE";
      setStored({ key, status: legacy ? "legacy" : "error", intent: null, item: null,
        error: legacy ? null : agentWorkspaceError(error, "read") });
    });
    return () => { active = false; controller.abort(); };
  }, [client, binding, source, availability, key, revision]);
  return { ...state, retry() { setStored({ key, status: "loading", intent: null, item: null, error: null }); setRevision(value => value + 1); } };
}
