import type { AgentTask } from "../../shared/ai/agentClient/types.ts";
import type { DesignerSnapshot } from "../create/designerSessionController.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

/** The public task contract does not expose individual image/review model stages. */
export function taskProgressLabel(task: AgentTask | null): string | null {
  if (!task || task.reason === "AI_AGENT_UPSTREAM_FAILED") return null;
  switch (task.state) {
    case "queued": return copy.queued;
    case "processing": return copy.processing;
    case "delivering": return copy.delivering;
    case "needs_review": return copy.needs_review;
    default: return null;
  }
}

type DesignerProgress = Pick<DesignerSnapshot, "session" | "busy" | "loading" | "uncertain" | "error" | "generationTaskId" | "outgoingMessage">;
export function creationProgressLabel(designer: DesignerProgress, task: AgentTask | null, readError: string | null): string {
  if (designer.uncertain || designer.session?.status === "outcome_unknown") return copy.confirmingSubmission;
  if (designer.error || readError) return copy.progressPaused;
  // A new message owns the feedback even while the previous task remains visible.
  if (designer.outgoingMessage) return copy.submittingDesign;
  if (designer.session?.status === "queued") return copy.designerQueued;
  if (designer.session?.status === "running") return copy.organizingDesign;
  if (designer.session?.generationIntent?.state === "pending") return copy.admittingGeneration;
  if (task?.id === designer.generationTaskId) {
    const progress = taskProgressLabel(task);
    if (progress) return progress;
  }
  return copy.refreshingStatus;
}
