import { createHash } from "node:crypto";
import { agentAppError, agentAppObject, type AgentAppCommand } from "./agent-app-task.ts";
import { privateResultId } from "./ai-private-result.ts";
import { captureWearableIntent } from "./wearable-display.ts";

/** A separate versioned entry point; the installed display-command parser remains unchanged. */
export function captureWearableAppCommand(value: unknown): AgentAppCommand {
  const body = agentAppObject(value, ["idempotencyKey", "expectedPriceVersion", "input"]);
  const id = privateResultId(body.idempotencyKey);
  if (typeof body.expectedPriceVersion !== "string" || !/^[A-Za-z0-9._-]{1,100}$/u.test(body.expectedPriceVersion)) throw agentAppError();
  const intent = captureWearableIntent(body.input), projectId = intent.projectId;
  const input = Object.freeze({ display_agent: intent });
  const fingerprint = createHash("sha256").update(JSON.stringify(["display", projectId, body.expectedPriceVersion, input])).digest("hex");
  return Object.freeze({ id, agent: "display", projectId, expectedPriceVersion: body.expectedPriceVersion, input, fingerprint });
}
