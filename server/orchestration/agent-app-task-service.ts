import { agentAppError, agentAppObject, captureAgentAppCommand, captureAgentAppHistoryQuery, captureAgentAppPolicy, type AgentAppPolicy, type AgentAppTaskRepository, type AppAgentKind } from "../context/agent-app-task.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import type { ConfirmedDisplayAgentIntent, DisplayAgentIntent } from "../context/display-agent-submission.ts";
import { captureAgentAppCancellation, type AgentAppTerminationRepository } from "../context/agent-app-termination.ts";
import { createAgentConfirmationTiming, type AgentConfirmationTimingSink } from "./agent-confirmation-timing.ts";
import { isTryOnIntent, type DisplaySourceProof, type TryOnIntent } from "../context/display-try-on.ts";

export function createAgentAppTaskService(repository: AgentAppTaskRepository, policies: Readonly<Record<AppAgentKind, AgentAppPolicy>>, ports: {
  confirmationTimingSink?: AgentConfirmationTimingSink;
  cancel: AgentAppTerminationRepository["cancel"];
  assertModelAccess(userId: string, modelId: string): Promise<void>;
  verifyDesignSource(userId: string, intent: ConfirmedDisplayAgentIntent): Promise<void>;
  verifyTryOnSources?(userId: string, intent: TryOnIntent): Promise<readonly DisplaySourceProof[]>;
  assertTryOnModelAccess?(userId: string, modelId: string): Promise<void>;
  assertVehicleAccess?(userId: string, selection: Readonly<{id:string;sha256:string;revision:string}>): Promise<void>;
  preflightVehicleTransfer?(): Promise<void>;
  readConfirmation(userId: string, generationId: string): Promise<{ confirmationId: string; design: { taskId: string; taskVersion: number; identitySha256: string } } | null>;
  confirm(userId: string, choice: { generationId: string; taskId: string; taskVersion: number; identitySha256: string; idempotencyKey: string }): Promise<{ confirmationId: string; replayed: boolean }>;
}) {
  const captured = { creative: captureAgentAppPolicy(policies.creative), display: captureAgentAppPolicy(policies.display) };
  const confirmationTiming = createAgentConfirmationTiming(ports.confirmationTimingSink);
  const service = {
    policies() {
      const view = (policy: AgentAppPolicy) => ({ priceVersion: policy.priceVersion, credits: policy.credits, dispatchTtlSeconds: policy.dispatchTtlSeconds, undeliveredPolicy: policy.undeliveredPolicy });
      return { creative: view(captured.creative), display: view(captured.display) };
    },
    async cancel(user: string, id: string, body: unknown) {
      const userId = privateResultId(user), generationId = privateResultId(id), key = captureAgentAppCancellation(body);
      const receipt = await ports.cancel(userId, generationId, key);
      return { ...receipt, item: await service.get(userId, generationId) };
    },
    async create(user: string, kind: AppAgentKind, body: unknown, requireDraft = false) {
      const userId = privateResultId(user), command = captureAgentAppCommand(kind, body);
      // Replays use the immutable admission even after processing; they never recreate a task.
      const prior = await repository.find(userId, command.id);
      let sourceProof: readonly DisplaySourceProof[] | undefined;
      if (!prior && kind === "display") {
        const intent = command.input.display_agent as DisplayAgentIntent;
        if (isTryOnIntent(intent)) {
          if (!ports.assertTryOnModelAccess || !ports.verifyTryOnSources) throw agentAppError("AI_TRY_ON_NOT_CONFIGURED", 503);
          await ports.assertTryOnModelAccess(userId, intent.modelId);
          sourceProof = await ports.verifyTryOnSources(userId, intent);
        } else {
          if (intent.modelId) await ports.assertModelAccess(userId, intent.modelId);
          if (intent.vehicle) {
            if (!ports.assertVehicleAccess || !ports.preflightVehicleTransfer) throw agentAppError("AI_DISPLAY_VEHICLE_UNAVAILABLE", 503);
            await ports.preflightVehicleTransfer();
            await ports.assertVehicleAccess(userId, intent.vehicle);
          }
          await ports.verifyDesignSource(userId, intent);
        }
      }
      const receipt = await repository.admit(userId, command, captured[kind], sourceProof, requireDraft);
      return { item: await service.get(userId, receipt.id), replayed: receipt.replayed };
    },
    async get(user: string, id: string) {
      const value = await repository.find(privateResultId(user), privateResultId(id));
      if (!value) throw agentAppError("AI_AGENT_APP_TASK_NOT_FOUND", 404); return value;
    },
    async displaySource(user: string, id: string) {
      const value = await repository.displaySource(privateResultId(user), privateResultId(id));
      if (!value) throw agentAppError("AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE", 404);
      return value;
    },
    async list(user: string, project: string) { return { items: await repository.list(privateResultId(user), privateResultId(project)) }; },
    async history(user: string, query: unknown) { return repository.history(privateResultId(user), captureAgentAppHistoryQuery(query)); },
    async confirmation(user: string, id: string) {
      const userId = privateResultId(user), generationId = privateResultId(id);
      const item = await service.get(userId, generationId), saved = await ports.readConfirmation(userId, generationId);
      if (!saved || item.agent !== "creative" || item.state !== "completed" || !item.design
        || item.design.taskId !== saved.design.taskId || item.design.taskVersion !== saved.design.taskVersion
        || item.design.identitySha256 !== saved.design.identitySha256) throw agentAppError("AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE", 404);
      return { item, confirmationId: saved.confirmationId };
    },
    async confirm(user: string, id: string, body: unknown) {
      const input = agentAppObject(body, ["idempotencyKey", "taskId", "taskVersion", "identitySha256"]);
      const userId = privateResultId(user), generationId = privateResultId(id);
      return confirmationTiming.run(generationId, async measure => {
        const task = await measure("task_read", () => service.get(userId, generationId));
        if (task.agent !== "creative" || task.state !== "completed" || !task.design || task.design.taskId !== input.taskId
          || task.design.taskVersion !== input.taskVersion || task.design.identitySha256 !== input.identitySha256) throw agentAppError("AI_AGENT_DESIGN_CONFIRMATION_CONFLICT", 409);
        const choice = { generationId: task.id, ...task.design, idempotencyKey: privateResultId(input.idempotencyKey) };
        return measure("confirmation_commit", () => ports.confirm(userId, choice));
      });
    },
  };
  return service;
}
