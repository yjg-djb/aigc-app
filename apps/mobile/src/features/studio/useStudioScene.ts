import { useState } from "react";
import type { AgentTask, DisplaySource, TaskReference } from "../../shared/ai/agentClient/index.ts";
import { canvasPending, type useAgentWorkspace } from "../agents/useAgentWorkspace.ts";
import { sceneWorks } from "./StudioSceneSources.tsx";
import { useDisplayWork } from "./useDisplayWork.ts";

/** Scene sources keep their real design identity; garment slots are irrelevant here. */
export function useStudioScene(live: ReturnType<typeof useAgentWorkspace>, scene: string, source?: TaskReference, modelId: string | null = null, workId?: string | null, restored?: DisplaySource | null, awaitingSource = false) {
  const [selectedId, setSelectedId] = useState<string | null>(source?.agent === "creative" ? source.id : null);
  const [accepted, setAccepted] = useState<{ id: string; signature: string } | null>(null);
  const targetId = workId ?? selectedId;
  const direct = useDisplayWork(live.client, targetId ?? undefined);
  const directTask = direct.task;
  const works = sceneWorks(live.client ? [...live.history,
    ...(directTask && !live.history.some(task => task.id === directTask.id) ? [directTask] : [])] : []);
  const selected = targetId !== null ? direct.task : !awaitingSource ? works[0] : undefined;
  const signature = JSON.stringify([selected?.id, selected?.design, modelId, scene.trim()]);
  const task = live.task;
  const matchesRestored = restored?.id === task?.id && restored?.workId === selected?.id
    && restored?.projectId === selected?.projectId && restored?.modelId === modelId && restored?.scene.trim() === scene.trim()
    && !!selected?.design && restored.design.taskId === selected.design.taskId
    && restored.design.taskVersion === selected.design.taskVersion && restored.design.identitySha256 === selected.design.identitySha256;
  const shownTask = task && (canvasPending(task) || !task.tryOn && task.agent === "display"
    && (matchesRestored || accepted?.id === task.id && accepted.signature === signature)) ? task : null;
  return { works, selected, error: direct.error ?? null, shownTask,
    retry: direct.retry,
    accept(task: AgentTask) { setAccepted({ id: task.id, signature }); },
    select(task: AgentTask) { if (live.busy || live.submissionUnconfirmed || canvasPending(live.task)) return;
      setSelectedId(task.id); live.dismissError(); },
    edited() { live.dismissError(); },
    generate() { if (!selected) return; return live.generateDisplay(selected, modelId, scene, task => setAccepted({ id: task.id, signature })); },
  };
}
