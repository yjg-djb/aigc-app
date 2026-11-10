import { captureVehicleProductAppCommand } from "../context/vehicle-product-command.ts";
import { captureVehicleProductIntent, type VehicleProductIntent } from "../context/vehicle-product-display.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { captureAgentAppPolicy, type AgentAppPolicy, type AgentAppTaskView } from "../context/agent-app-task.ts";

export function createVehicleProductTaskService(ports: {
  readonly policy: AgentAppPolicy;
  find(user: string, id: string): Promise<AgentAppTaskView | null>;
  admit(user: string, request: unknown, policy: AgentAppPolicy, requireDraft?: boolean): Promise<{ readonly id: string; readonly replayed: boolean }>;
  readIntent(user: string, id: string): Promise<unknown>;
  preflight(): Promise<void>;
  assertVehicleAccess(user: string, selection: VehicleProductIntent["vehicle"]): Promise<void>;
}) {
  const policy = captureAgentAppPolicy(ports.policy);
  return {
    async availability() { await ports.preflight(); return { version: "vehicle_catalog_film_v1" as const, available: true as const }; },
    async create(user: string, body: unknown, requireDraft = false) {
      const userId = privateResultId(user), command = captureVehicleProductAppCommand(body);
      const intent = captureVehicleProductIntent(command.input.display_agent);
      if (!await ports.find(userId, command.id)) { await ports.preflight(); await ports.assertVehicleAccess(userId, intent.vehicle); }
      const receipt = await ports.admit(userId, body, policy, requireDraft), item = await ports.find(userId, receipt.id);
      if (!item) throw Error("AI_VEHICLE_ADMISSION_RECEIPT_MISSING");
      return { item, replayed: receipt.replayed };
    },
    async source(user: string, id: string) {
      const userId = privateResultId(user), generationId = privateResultId(id);
      return { id: generationId, intent: captureVehicleProductIntent(await ports.readIntent(userId, generationId)) };
    },
  };
}
