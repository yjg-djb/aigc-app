import type { IncomingMessage, ServerResponse } from "node:http";
export function createAiOperationsRoutes<P>(options: {
  service: {read(principal:P):Promise<unknown>;update(principal:P,body:unknown,header:unknown):Promise<unknown>};
  authenticate(req: IncomingMessage): Promise<P>;
  readJsonBody(req: IncomingMessage): Promise<unknown>; send(res: ServerResponse, status: number, body: unknown): void }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    if (url.pathname !== "/api/admin/ai-operations" || !["GET", "PATCH"].includes(req.method || "")) return false;
    const principal = await options.authenticate(req);
    if (req.method === "GET") options.send(res, 200, await options.service.read(principal));
    else options.send(res, 200, await options.service.update(principal,await options.readJsonBody(req),req.headers["idempotency-key"]));
    return true;
  };
}
