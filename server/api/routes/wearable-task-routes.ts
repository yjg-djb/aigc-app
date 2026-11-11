import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody } from "../http.mjs";
import { sendAgentTask } from "./agent-billing-response.ts";
import { agentAppError } from "./agent-display-boundary.ts";

export function createWearableTaskRoutes(options: { authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service?: {
    availability(): Promise<unknown>;
    source(accountId: string, taskId: string): Promise<unknown>;
    create(accountId: string, body: unknown): Promise<unknown>;
  } }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const root = "/api/ai/wearable/tasks", capability = url.pathname === "/api/ai/wearable/capability";
    const source = /^\/api\/ai\/wearable\/tasks\/([0-9a-f-]{36})\/source$/u.exec(url.pathname);
    if (!(req.method === "POST" && url.pathname === root || req.method === "GET" && (source || capability))) return false;
    if (!options.service) throw agentAppError("AI_WEARABLE_NOT_CONFIGURED", 503);
    if (url.search) throw agentAppError();
    const controller = new AbortController(), stop = () => { if (!res.writableEnded) controller.abort(); };
    req.once("aborted", stop); res.once("close", stop);
    try {
      const { accountId } = await options.authenticate(req); controller.signal.throwIfAborted();
      res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
      if (capability) sendAgentTask(req, res, 200, await options.service.availability());
      else if (source) sendAgentTask(req, res, 200, await options.service.source(accountId, source[1]!));
      else {
        const body = await readJsonBody(req, 65536); controller.signal.throwIfAborted();
        // Once committed, a disconnected client must query this same idempotency key.
        sendAgentTask(req, res, 202, await options.service.create(accountId, body));
      }
      return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
