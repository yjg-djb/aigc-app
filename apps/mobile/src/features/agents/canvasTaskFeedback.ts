import type { AgentTask } from "../../shared/ai/agentClient/types.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

/** Public, stable task reasons only. Provider diagnostics and review prose never become user instructions. */
export function canvasTaskFailureMessage(task: AgentTask | null): string | null {
  if (!task || !["failed", "unavailable", "cancelled"].includes(task.state)) return null;
  switch (task.reason) {
    case "AI_DESIGNER_REFERENCE_UNAVAILABLE":
      return task.billing.state === "released" ? copy.referenceUnavailableReleased : copy.referenceUnavailable;
    case "AI_AGENT_OUTPUT_REVIEW_UNAVAILABLE":
      return task.billing.state === "released" ? copy.outputReviewUnavailableReleased : copy.outputReviewUnavailable;
    case "AI_AGENT_UPSTREAM_FAILED": return copy.upstreamFailed;
    case "AI_AGENT_CONTENT_REVIEW_REQUIRED":
    case "AI_DISPLAY_CONTENT_REVIEW_REQUIRED": return copy.contentReviewFailed;
    case "AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW": return copy.partialDisplayFailed;
    default: return null;
  }
}
