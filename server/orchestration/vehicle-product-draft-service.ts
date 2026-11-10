import { submitRecoverableDraft } from "./agent-draft-submission.ts";
import { agentAppError, agentAppObject } from "../context/agent-app-task.ts";
import type { AgentAppDraftRepository } from "../context/agent-app-draft.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { captureVehicleProductAppCommand } from "../context/vehicle-product-command.ts";
import type { createVehicleProductTaskService } from "./vehicle-product-task-service.ts";

/** Persist exactly one unresolved paid choice for reliable response-loss recovery. */
export function createVehicleProductDraftService(drafts: AgentAppDraftRepository, tasks: ReturnType<typeof createVehicleProductTaskService>,
  terms: { readonly priceVersion: string; readonly credits: number; readonly dispatchTtlSeconds: number;
    readonly undeliveredPolicy: "hold_for_review_v1" | "release_undelivered_v1" }) {
  const policy = Object.freeze({ ...terms });
  return {
    list: drafts.list,
    async save(account: string, value: unknown) {
      const userId = privateResultId(account), raw = agentAppObject(value, ["version", "accountId", "agent", "terms", "body"]);
      if (raw.version !== 1 || raw.accountId !== userId || raw.agent !== "display") throw agentAppError();
      const command = captureVehicleProductAppCommand(raw.body), provided = agentAppObject(raw.terms, ["priceVersion", "credits", "dispatchTtlSeconds", "undeliveredPolicy"]);
      if (command.expectedPriceVersion !== policy.priceVersion || Object.entries(policy).some(([key, value]) => provided[key] !== value))
        throw agentAppError("AI_AGENT_APP_PRICE_CHANGED", 409);
      return drafts.save(userId, { version: 1, accountId: userId, agent: "display", terms: policy,
        body: JSON.parse(JSON.stringify(raw.body)) as Record<string, unknown> }, command.fingerprint);
    },
    async submit(account: string, id: string, body: unknown) {
      agentAppObject(body, []);
      const userId = privateResultId(account), saved = await drafts.get(userId, privateResultId(id));
      return submitRecoverableDraft(drafts, userId, id, async () => {
        if (Object.entries(policy).some(([key, value]) => saved.command.terms[key as keyof typeof policy] !== value))
          throw agentAppError("AI_AGENT_APP_PRICE_CHANGED", 409);
        return tasks.create(userId, saved.command.body, true);
      }, () => tasks.create(userId, saved.command.body, true));
    },
  };
}
