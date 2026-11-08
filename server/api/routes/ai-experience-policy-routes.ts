import type { IncomingMessage, ServerResponse } from "node:http";
export function createExperiencePolicyRoutes<P>(options: {
  service: { read(principal: P): Promise<unknown>; update(principal: P, body: unknown, header: unknown): Promise<unknown> };
  authenticate(req: IncomingMessage): Promise<P>;
  readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, body: unknown): void;
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    if (url.pathname !== "/api/admin/ai-experience-policy" || !["GET", "POST"].includes(req.method || "")) return false;
    const principal = await options.authenticate(req);
    const result = req.method === "GET" ? await options.service.read(principal) : await options.service.update(principal, await options.readJsonBody(req), req.headers["idempotency-key"]);
    options.send(res, 200, result);
    return true;
  };
}
