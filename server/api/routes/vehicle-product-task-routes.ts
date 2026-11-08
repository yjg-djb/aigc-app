import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, send } from "../http.mjs";
import type { createVehicleProductTaskService } from "../../orchestration/vehicle-product-task-service.ts";
import { agentAppError } from "../../context/agent-app-task.ts";

export function createVehicleProductTaskRoutes(options: { authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service?: ReturnType<typeof createVehicleProductTaskService> }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const root = "/api/ai/vehicle-product/tasks", capability = url.pathname === "/api/ai/vehicle-product/capability";
    const source = /^\/api\/ai\/vehicle-product\/tasks\/([0-9a-f-]{36})\/source$/u.exec(url.pathname);
    if (!(req.method === "POST" && url.pathname === root || req.method === "GET" && (source || capability))) return false;
    if (!options.service) throw agentAppError("AI_VEHICLE_PRODUCT_NOT_CONFIGURED", 503);
    if (url.search) throw agentAppError();
    const controller = new AbortController(), stop = () => { if (!res.writableEnded) controller.abort(); };
    req.once("aborted", stop); res.once("close", stop);
    try {
      const { accountId } = await options.authenticate(req); controller.signal.throwIfAborted();
      res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
      if (capability) send(res, 200, await options.service.availability());
      else if (source) send(res, 200, await options.service.source(accountId, source[1]!));
      else { const body = await readJsonBody(req, 65536); controller.signal.throwIfAborted(); send(res, 202, await options.service.create(accountId, body)); }
      return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
