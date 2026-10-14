import type { IncomingMessage, ServerResponse } from "node:http";
import type { IdentityPrincipal } from "../../context/account.ts";
import type { CategoryGovernanceService } from "../../orchestration/category-governance-service.ts";

interface Dependencies {
  readonly service: CategoryGovernanceService; authenticate(req: IncomingMessage): Promise<IdentityPrincipal>;
  readJsonBody(req: IncomingMessage): Promise<unknown>; send(res: ServerResponse, status: number, payload: unknown): void;
}

/** GET/POST /api/admin/product-categories, PATCH /api/admin/product-categories/:id (platform realm). */
export function createCategoryGovernanceRoutes({ service, authenticate, readJsonBody, send }: Dependencies) {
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
