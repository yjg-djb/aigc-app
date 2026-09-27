import type { IncomingMessage, ServerResponse } from "node:http";
import { send } from "../http.mjs";

export function createAgentAppProgressRoutes(dependencies: {
  authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readonly service: { get(userId: string, id: string, signal: AbortSignal): Promise<unknown> };
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    const match = /^\/api\/ai\/agent-tasks\/([0-9a-f-]{36})\/progress$/u.exec(url.pathname);
    if (req.method !== "GET" || !match) return false;
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
    if (url.search) throw Object.assign(new Error("Agent 进度请求参数无效"), { statusCode: 400, code: "AI_AGENT_APP_INPUT_INVALID", expose: true });
    const controller = new AbortController(), stop = () => controller.abort();
    req.once("aborted", stop); res.once("close", stop); if (req.aborted || res.destroyed) stop();
    try {
      const actor = await dependencies.authenticate(req); controller.signal.throwIfAborted();
      const result = await dependencies.service.get(actor.accountId, match[1]!, controller.signal);
      controller.signal.throwIfAborted(); send(res, 200, result);
      return true;
    } finally { req.removeListener("aborted", stop); res.removeListener("close", stop); }
  };
}
