// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createAgentAppDraftRoutes } from "../../server/api/routes/agent-app-draft-routes.ts";
import { createWearableTaskRoutes } from "../../server/api/routes/wearable-task-routes.ts";
import { createWearableDraftRoutes } from "../../server/api/routes/wearable-draft-routes.ts";
import { createVehicleProductTaskRoutes } from "../../server/api/routes/vehicle-product-task-routes.ts";
import { createVehicleProductDraftRoutes } from "../../server/api/routes/vehicle-product-draft-routes.ts";
const id = randomUUID(), accountId = randomUUID();
const item = { id, agent: "display", billing: { credits: 2, state: "charged", funding: { source: "daily", reservedCredits: 0, chargedCredits: 0 } } };
const payload = { item, replayed: false }, service = {
  async session() { return { accountId }; }, async list() { return { items: [] }; }, async save() { return {}; }, async submit() { return payload; },
  async create() { return payload; }, async availability() { return {}; }, async source() { return {}; },
};
const options = { async authenticate() { return { accountId }; }, service };
const cases = [
  ["creative and display drafts", createAgentAppDraftRoutes(options), `/api/ai/agent-tasks/drafts/${id}/submit`],
  ["wearable tasks", createWearableTaskRoutes(options), "/api/ai/wearable/tasks"],
  ["wearable drafts", createWearableDraftRoutes(options), `/api/ai/wearable/drafts/${id}/submit`],
  ["vehicle tasks", createVehicleProductTaskRoutes(options), "/api/ai/vehicle-product/tasks"],
  ["vehicle drafts", createVehicleProductDraftRoutes(options), `/api/ai/vehicle-product/drafts/${id}/submit`],
] as const;
describe("every task admission wire negotiates billing", () => {
  it.each(cases)("%s preserves legacy payloads unless version 1 is explicitly requested", async (_name, route, path) => {
    const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).catch(() => { res.statusCode = 500; res.end(); }); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      for (const capability of [undefined, "0", "1"]) {
        const response = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(capability ? { "X-IDO-Agent-Billing": capability } : {}) }, body: "{}" });
        expect(response.status).toBe(202); expect(response.headers.get("access-control-allow-headers")).toContain("X-IDO-Agent-Billing");
        const value = await response.json();
        expect(value).toEqual(capability === "1" ? payload : { item: { id, agent: "display", billing: { credits: 2, state: "charged" } }, replayed: false });
      }
    } finally { await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }); }
  });
});
