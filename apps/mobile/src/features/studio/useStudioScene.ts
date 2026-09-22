import { useEffect, useState } from "react";
import type { AgentTask, TaskReference } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceError, canvasPending, type useAgentWorkspace } from "../agents/useAgentWorkspace.ts";
import { sceneWorks } from "./StudioSceneSources.tsx";

/** Scene sources keep their real design identity; garment slots are irrelevant here. */
export function useStudioScene(live: ReturnType<typeof useAgentWorkspace>, scene: string, source?: TaskReference) {
  const [selectedId, setSelectedId] = useState<string | null>(source?.agent === "creative" ? source.id : null);
  const [direct, setDirect] = useState<AgentTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);
  const [accepted, setAccepted] = useState<{ id: string; signature: string } | null>(null);
  const works = sceneWorks([...live.history, ...(direct && !live.history.some(task => task.id === direct.id) ? [direct] : [])]);
  const selected = works.find(task => task.id === selectedId) ?? (selectedId === null ? works[0] : undefined);
  const signature = JSON.stringify([selected?.id, selected?.design, scene.trim()]);
  useEffect(() => {
    if (!live.client || source?.agent !== "creative") return;
    let active = true;
    void live.client.get(source).then(task => { if (active) { setDirect(task); setError(null); } },
      failure => { if (active) setError(agentWorkspaceError(failure, "read")); });
    return () => { active = false; };
  }, [live.client, source?.agent, source?.id, source?.projectId, source?.accountId]);
  const task = live.task;
  const shownTask = task && (canvasPending(task) || !task.tryOn && task.agent === "display"
    && (!edited || accepted?.id === task.id && accepted.signature === signature)) ? task : null;
  return { works, selected, error, shownTask,
    accept(task: AgentTask) { setAccepted({ id: task.id, signature }); },
    select(task: AgentTask) { if (live.busy || live.submissionUnconfirmed || canvasPending(live.task)) return;
      setSelectedId(task.id); setEdited(true); setError(null); },
    edited() { setEdited(true); },
    generate() { if (!selected) return; return live.generateDisplay(selected, null, scene, task => setAccepted({ id: task.id, signature })); },
  };
}
