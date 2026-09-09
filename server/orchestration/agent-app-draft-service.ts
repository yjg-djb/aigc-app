import { captureAgentDraft, type AgentAppDraftRepository } from "../context/agent-app-draft.ts";
import { agentAppError, agentAppObject } from "../context/agent-app-task.ts";
import type { createAgentAppTaskService } from "./agent-app-task-service.ts";

export function createAgentAppDraftService(drafts: AgentAppDraftRepository, tasks: ReturnType<typeof createAgentAppTaskService>) {
  return {
    session: drafts.session,
    list: drafts.list,
    async save(accountId: string, body: unknown) {
      const captured = captureAgentDraft(accountId, body, tasks.policies());
      return drafts.save(accountId, captured.command, captured.fingerprint);
    },
    async submit(accountId: string, id: string, body: unknown) {
      agentAppObject(body, []);
      const { command } = await drafts.get(accountId, id), policy = tasks.policies()[command.agent];
      if (Object.entries(policy).some(([key, value]) => command.terms[key as keyof typeof policy] !== value))
        throw agentAppError("AI_AGENT_APP_PRICE_CHANGED", 409);
      return tasks.create(accountId, command.agent, command.body);
    },
  };
}
