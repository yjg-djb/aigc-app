import type { IncomingMessage, ServerResponse } from "node:http";
// The api layer imports only the api layer: the principal (P) is opaque here and the service is the structural surface
// this route calls; the composition root passes the orchestration service and the account principal.
export interface CategoryGovernanceRouteService<P> {
  list(principal: P): Promise<unknown>;
  create(principal: P, body: unknown, rawKey: unknown): Promise<unknown>;
  update(principal: P, id: string, body: unknown, rawKey: unknown): Promise<unknown>;
}
interface Dependencies<P> {
  readonly service: CategoryGovernanceRouteService<P>; authenticate(req: IncomingMessage): Promise<P>;
  readJsonBody(req: IncomingMessage): Promise<unknown>; send(res: ServerResponse, status: number, payload: unknown): void;
}

/** GET/POST /api/admin/product-categories, PATCH /api/admin/product-categories/:id (platform realm). */
export function createCategoryGovernanceRoutes<P>({ service, authenticate, readJsonBody, send }: Dependencies<P>) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    if (url.pathname === "/api/admin/product-categories") {
      if (req.method === "GET") { send(res, 200, await service.list(await authenticate(req))); return true; }
      if (req.method === "POST") { send(res, 201, await service.create(await authenticate(req), await readJsonBody(req), req.headers["idempotency-key"])); return true; }
      return false;
    }
    const match = url.pathname.match(/^\/api\/admin\/product-categories\/([^/]+)$/u);
    if (match && req.method === "PATCH") { send(res, 200, await service.update(await authenticate(req), decodeURIComponent(match[1]!), await readJsonBody(req), req.headers["idempotency-key"])); return true; }
    return false;
  };
}
