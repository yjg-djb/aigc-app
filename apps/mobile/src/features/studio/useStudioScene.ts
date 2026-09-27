import { useEffect, useState } from "react";
import type { AgentTask, DisplaySource, TaskReference } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceError, canvasPending, type useAgentWorkspace } from "../agents/useAgentWorkspace.ts";
import { sceneWorks } from "./StudioSceneSources.tsx";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

/** Scene sources keep their real design identity; garment slots are irrelevant here. */
export function useStudioScene(live: ReturnType<typeof useAgentWorkspace>, scene: string, source?: TaskReference, modelId: string | null = null, workId?: string | null, restored?: DisplaySource | null, awaitingSource = false) {
  const [selectedId, setSelectedId] = useState<string | null>(source?.agent === "creative" ? source.id : null);
  const [direct, setDirect] = useState<AgentTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [accepted, setAccepted] = useState<{ id: string; signature: string } | null>(null);
  const works = sceneWorks([...live.history, ...(direct && !live.history.some(task => task.id === direct.id) ? [direct] : [])]);
  const targetId = workId ?? selectedId;
  const selected = works.find(task => task.id === targetId) ?? (targetId === null && !awaitingSource ? works[0] : undefined);
  const signature = JSON.stringify([selected?.id, selected?.design, modelId, scene.trim()]);
  useEffect(() => {
    if (!live.client || !targetId) return;
    const abort = new AbortController(); let active = true;
    void live.client.getOwnedTask(targetId, abort.signal).then(task => { if (active) {
      const available = sceneWorks([task]).length > 0;
      setDirect(available ? task : null); setError(available ? null : copy.sourceUnavailable);
    } },
      failure => { if (active) setError(agentWorkspaceError(failure, "read")); });
    return () => { active = false; abort.abort(); };
  }, [live.client, targetId, revision]);
  const task = live.task;
  const matchesRestored = restored?.id === task?.id && restored?.workId === selected?.id
    && restored?.projectId === selected?.projectId && restored?.modelId === modelId && restored?.scene.trim() === scene.trim()
    && !!selected?.design && restored.design.taskId === selected.design.taskId
    && restored.design.taskVersion === selected.design.taskVersion && restored.design.identitySha256 === selected.design.identitySha256;
  const shownTask = task && (canvasPending(task) || !task.tryOn && task.agent === "display"
    && (matchesRestored || accepted?.id === task.id && accepted.signature === signature)) ? task : null;
  return { works, selected, error, shownTask,
    retry() { setError(null); setRevision(value => value + 1); },
    accept(task: AgentTask) { setAccepted({ id: task.id, signature }); },
    select(task: AgentTask) { if (live.busy || live.submissionUnconfirmed || canvasPending(live.task)) return;
      setSelectedId(task.id); setError(null); live.dismissError(); },
    edited() { live.dismissError(); },
    generate() { if (!selected) return; return live.generateDisplay(selected, modelId, scene, task => setAccepted({ id: task.id, signature })); },
  };
}
