import { captureWearableAppCommand } from "../context/wearable-command.ts";
import { captureWearableIntent, type WearableIntent } from "../context/wearable-display.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { captureAgentAppPolicy, type AgentAppPolicy, type AgentAppTaskView } from "../context/agent-app-task.ts";

import type { DisplaySourceProof } from "../context/display-try-on.ts";

/** Separate, opt-in admission avoids changing installed clients' task contracts. */
export function createWearableTaskService(ports: {
  readonly policy: AgentAppPolicy;
  find(user: string, id: string): Promise<AgentAppTaskView | null>;
  admit(user: string, request: unknown, policy: AgentAppPolicy, sourceProof?: readonly DisplaySourceProof[], requireDraft?: boolean): Promise<{ readonly id: string; readonly replayed: boolean }>;
  readIntent(user: string, id: string): Promise<unknown>;
  preflight(): Promise<void>;
  verifySources(user: string, intent: WearableIntent): Promise<readonly DisplaySourceProof[]>;
  assertModelAccess(user: string, model: string): Promise<void>;
}) {
  const policy = captureAgentAppPolicy(ports.policy);
  return {
    async availability() {
      await ports.preflight();
      return { version: "wearable_display_v1" as const, available: true as const };
    },
    async create(user: string, body: unknown, requireDraft = false) {
      const userId = privateResultId(user), command = captureWearableAppCommand(body);
      const intent = captureWearableIntent(command.input.display_agent);
      let sourceProof: readonly DisplaySourceProof[] | undefined;
      if (!await ports.find(userId, command.id)) {
        await ports.preflight();
        await ports.assertModelAccess(userId, intent.modelId);
        sourceProof = await ports.verifySources(userId, intent);
      }
      const receipt = await ports.admit(userId, body, policy, sourceProof, requireDraft);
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
