import type { AgentTask } from "../../shared/ai/agentClient/types.ts";
import type { AgentTaskProgress } from "../../shared/ai/agentClient/index.ts";
import type { DesignerSnapshot } from "../create/designerSessionController.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

/**
 * The model step a running design is on (draw, place, check, render), from the progress view. Index 0 is the
 * drawing and its review, index 1 the realism render and its review. Null when the view has no design steps.
 */
export function designStageLabel(progress: AgentTaskProgress | null): string | null {
  if (!progress || progress.runtimeState === null) return null;
  const stages = progress.stages.filter(stage => stage.assetKind === "design" || stage.assetKind === null);
  let stage: string;
  if (progress.runtimeState === "completed") stage = copy.stageFinishing;
  else {
    const open = [...stages].reverse().find(item => item.state === "open"), last = stages.at(-1);
    if (open) stage = open.capability === "vision" ? copy.stageCheck : open.assetIndex === 1 ? copy.stageRender
      : open.generationVariant && open.generationVariant !== "initial" ? copy.stageRedraw : copy.stageArtwork;
    else if (!last) stage = copy.stageArtwork;
    else if (last.capability === "image") stage = last.assetIndex === 1 ? copy.stageRender : copy.stagePlace;
    else stage = last.assetIndex === 1 ? copy.stageFinishing : copy.stageCheck;
  }
  const seconds = progress.elapsedMs === null ? null : Math.max(0, Math.round(progress.elapsedMs / 1000));
  return seconds === null ? stage : `${stage} · ${copy.elapsed(seconds)}`;
}

/** The public task contract does not expose model stages; the progress view adds them when available. */
export function taskProgressLabel(task: AgentTask | null, progress: AgentTaskProgress | null = null): string | null {
  if (!task || task.reason === "AI_AGENT_UPSTREAM_FAILED") return null;
  switch (task.state) {
    case "queued": return copy.queued;
    case "processing": return (progress?.id === task.id ? designStageLabel(progress) : null) ?? copy.processing;
    case "delivering": return copy.delivering;
    case "needs_review": return copy.needs_review;
    default: return null;
  }
}

type DesignerProgress = Pick<DesignerSnapshot, "session" | "busy" | "loading" | "uncertain" | "error" | "generationTaskId" | "outgoingMessage">
  & Partial<Pick<DesignerSnapshot, "startingGeneration">>;
export function creationProgressLabel(designer: DesignerProgress, task: AgentTask | null, readError: string | null,
  progress: AgentTaskProgress | null = null): string {
  if (designer.uncertain || designer.session?.status === "outcome_unknown") return copy.confirmingSubmission;
  if (designer.error || readError) return copy.progressPaused;
  // A new message owns the feedback even while the previous task remains visible.
  if (designer.outgoingMessage) return copy.submittingDesign;
  if (designer.session?.status === "queued") return copy.designerQueued;
  if (designer.session?.status === "running") return copy.organizingDesign;
  if (designer.session?.generationIntent?.state === "pending") return copy.admittingGeneration;
  if (designer.startingGeneration && task?.id !== designer.generationTaskId) return copy.admittingGeneration;
  if (task?.id === designer.generationTaskId) {
    const label = taskProgressLabel(task, progress);
    if (label) return label;
  }
  return copy.refreshingStatus;
}
