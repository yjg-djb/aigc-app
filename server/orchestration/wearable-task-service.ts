import { captureWearableAppCommand } from "../context/wearable-command.ts";
import { captureWearableIntent } from "../context/wearable-display.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { captureAgentAppPolicy, type AgentAppPolicy, type AgentAppTaskView } from "../context/agent-app-task.ts";

/** Separate, opt-in admission avoids changing installed clients' task contracts. */
export function createWearableTaskService(ports: {
  readonly policy: AgentAppPolicy;
  find(user: string, id: string): Promise<AgentAppTaskView | null>;
  admit(user: string, request: unknown, policy: AgentAppPolicy): Promise<{ readonly id: string; readonly replayed: boolean }>;
  readIntent(user: string, id: string): Promise<unknown>;
  preflight(): Promise<void>;
  assertModelAccess(user: string, model: string): Promise<void>;
}) {
  const policy = captureAgentAppPolicy(ports.policy);
  return {
    async availability() {
      await ports.preflight();
      return { version: "wearable_display_v1" as const, available: true as const };
    },
    async create(user: string, body: unknown) {
      const userId = privateResultId(user), command = captureWearableAppCommand(body);
      const intent = captureWearableIntent(command.input.display_agent);
      if (!await ports.find(userId, command.id)) {
        await ports.preflight();
        await ports.assertModelAccess(userId, intent.modelId);
      }
      const receipt = await ports.admit(userId, body, policy);
      const item = await ports.find(userId, receipt.id);
      if (!item) throw Error("AI_WEARABLE_ADMISSION_RECEIPT_MISSING");
      return { item, replayed: receipt.replayed };
    },
    async source(user: string, id: string) {
      const userId = privateResultId(user), generationId = privateResultId(id);
      const intent = captureWearableIntent(await ports.readIntent(userId, generationId));
      return { id: generationId, intent };
    },
  };
}
