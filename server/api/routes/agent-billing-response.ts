import type { IncomingMessage, ServerResponse } from "node:http";
import { send } from "../http.mjs";
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
/** Installed clients reject unknown billing fields. Only an explicit capability
 * negotiation exposes funding; immutable quote and cancellation facts stay intact. */
export function projectAgentBilling(value: unknown, negotiated: boolean): unknown {
  if (negotiated) return value;
  const root = object(value); if (!root) return value;
  const billing = object(root.billing);
  if (billing && typeof root.id === "string" && (root.agent === "creative" || root.agent === "display")) {
    const legacyBilling = { ...billing }; delete legacyBilling.funding;
    return { ...root, billing: legacyBilling };
  }
  return { ...root,
    ...(Object.hasOwn(root, "item") ? { item: projectAgentBilling(root.item, false) } : {}),
    ...(Object.hasOwn(root, "task") ? { task: projectAgentBilling(root.task, false) } : {}),
    ...(Array.isArray(root.items) ? { items: root.items.map(item => projectAgentBilling(item, false)) } : {}),
  };
}
export function sendAgentTask(req: IncomingMessage, res: ServerResponse, status: number, value: unknown): void {
  const vary = String(res.getHeader("Vary") ?? "").split(",").map(value => value.trim()).filter(Boolean);
  if (!vary.some(value => value.toLowerCase() === "x-ido-agent-billing")) vary.push("X-IDO-Agent-Billing");
  res.setHeader("Vary", vary.join(", "));
  send(res, status, projectAgentBilling(value, req.headers["x-ido-agent-billing"] === "1"));
}
