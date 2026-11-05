import { useState } from "react";
import type { AgentTask, DisplaySource, DisplayVehicleSelection, TaskReference } from "../../shared/ai/agentClient/index.ts";
import { canvasPending, type useAgentWorkspace } from "../agents/useAgentWorkspace.ts";
import { sceneWorks } from "./StudioSceneSources.tsx";
import { useDisplayWork } from "./useDisplayWork.ts";

/** Scene sources keep their real design identity; garment slots are irrelevant here. */
export function useStudioScene(live: ReturnType<typeof useAgentWorkspace>, scene: string, source?: TaskReference, modelId: string | null = null, workId?: string | null, restored?: DisplaySource | null, awaitingSource = false, options: { autoSelectFirst?: boolean; vehicle?: DisplayVehicleSelection | null } = {}) {
  const [selectedId, setSelectedId] = useState<string | null>(source?.agent === "creative" ? source.id : null);
  const [accepted, setAccepted] = useState<{ id: string; signature: string } | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [cleared, setCleared] = useState(false);
  const candidateId = workId ?? selectedId;
  const targetId = candidateId && !removed.has(candidateId) ? candidateId : null;
  const direct = useDisplayWork(live.client, targetId ?? undefined);
  const directTask = direct.task;
  const works = sceneWorks(live.client ? [...live.history,
    ...(directTask && !live.history.some(task => task.id === directTask.id) ? [directTask] : [])] : []).filter(task => !removed.has(task.id));
  const selected = targetId !== null ? direct.task : !awaitingSource && !cleared && options.autoSelectFirst !== false ? works[0] : undefined;
  const signature = JSON.stringify([selected?.id, selected?.design, modelId, scene.trim(), options.vehicle ?? null]);
  const task = live.task;
  const matchesRestored = restored?.id === task?.id && restored?.workId === selected?.id
    && restored?.projectId === selected?.projectId && restored?.modelId === modelId && restored?.scene.trim() === scene.trim()
    && !!selected?.design && restored.design.taskId === selected.design.taskId
    && restored.design.taskVersion === selected.design.taskVersion && restored.design.identitySha256 === selected.design.identitySha256;
  const matchesVehicle = JSON.stringify(restored?.vehicle ?? null) === JSON.stringify(options.vehicle ?? null);
  const shownTask = task && (canvasPending(task) || !task.tryOn && task.agent === "display"
    && (matchesRestored && matchesVehicle || accepted?.id === task.id && accepted.signature === signature)) ? task : null;
  return { works, selected, error: direct.error ?? null, shownTask,
    retry: direct.retry,
    accept(task: AgentTask) { setAccepted({ id: task.id, signature }); },
    select(task: AgentTask) { if (live.busy || live.submissionUnconfirmed || canvasPending(live.task)) return;
      setCleared(false); setSelectedId(task.id); live.dismissError(); },
    reconcileWork(id: string, revoked: boolean) {
      if (revoked) setRemoved(current => new Set([...current, id]));
      if (targetId === id || selected?.id === id) { setSelectedId(null); setCleared(true); setAccepted(null); }
    },
    clear() { if (live.busy || live.submissionUnconfirmed || canvasPending(live.task)) return;
      setSelectedId(null); setCleared(true); setAccepted(null); live.dismissError(); },
    edited() { live.dismissError(); },
    generate() { if (!selected) return; return live.generateDisplay(selected, modelId, scene, task => setAccepted({ id: task.id, signature }), options.vehicle ?? undefined); },
  };
}
