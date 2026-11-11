import type { AgentTask } from "../../shared/ai/agentClient/types.ts";
/** Show settled paid consumption only when this task has funding evidence. A
 * reservation is not a charge; unknown historical billing retains its quote. */
export function creationTaskCredits(task: AgentTask | null | undefined): number | undefined {
  return task?.billing.funding?.chargedCredits ?? task?.billing.credits;
}
