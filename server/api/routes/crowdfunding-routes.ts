import type { IncomingMessage, ServerResponse } from "node:http";

import type { IdentityPrincipal } from "../../context/account.ts";
import type { CrowdfundingService } from "../../orchestration/crowdfunding-service.ts";

interface Dependencies {
  readonly service: Omit<CrowdfundingService, "settle" | "creatorQualified">;
  authenticate(req: IncomingMessage): Promise<IdentityPrincipal>;
  optionalAuthenticate(req: IncomingMessage): Promise<IdentityPrincipal | null>;
  readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}

/** Crowdfunding phase 1 (user-approved 2026-11-04): public reads, reservations, the store back office, platform review and settings. */
export function createCrowdfundingRoutes({ service, authenticate, optionalAuthenticate, readJsonBody, send }: Dependencies) {
  return async ({ req, res, url }: { readonly req: IncomingMessage; readonly res: ServerResponse; readonly url: URL }): Promise<boolean> => {
    const path = url.pathname, method = req.method, decode = (value: string | undefined) => decodeURIComponent(value ?? "");
    if (path === "/api/crowdfunding" && method === "GET") {
      send(res, 200, await service.listPublic(await optionalAuthenticate(req), { filter: url.searchParams.get("filter"), cursor: url.searchParams.get("cursor"), limit: url.searchParams.get("limit") }));
      return true;
    }
    const reservation = path.match(/^\/api\/crowdfunding\/([^/]+)\/reservation$/u);
    if (reservation && method === "PUT") { send(res, 200, await service.reserve(await authenticate(req), decode(reservation[1]), await readJsonBody(req))); return true; }
    const item = path.match(/^\/api\/crowdfunding\/([^/]+)$/u);
    if (item && method === "GET") { send(res, 200, await service.getPublic(await optionalAuthenticate(req), decode(item[1]))); return true; }
    if (path === "/api/me/crowdfunding-reservations" && method === "GET") { send(res, 200, await service.myReservations(await authenticate(req))); return true; }

    if (path === "/api/merchant/crowdfunding") {
      if (method === "GET") { send(res, 200, await service.listStore(await authenticate(req))); return true; }
      if (method === "POST") {
        const key = req.headers["idempotency-key"], result = await service.createDraft(await authenticate(req), await readJsonBody(req), key);
        res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
        send(res, result.replayed ? 200 : 201, result.item);
        return true;
      }
      return false;
    }
    const storeAction = path.match(/^\/api\/merchant\/crowdfunding\/([^/]+)\/(submit|withdraw|end|price)$/u);
    if (storeAction && method === "POST") {
      const principal = await authenticate(req), id = decode(storeAction[1]), body = await readJsonBody(req);
      const action = storeAction[2];
      send(res, 200, action === "submit" ? await service.submit(principal, id, body) : action === "withdraw" ? await service.withdraw(principal, id, body)
        : action === "end" ? await service.endEarly(principal, id, body) : await service.price(principal, id, body));
      return true;
    }
    const storeItem = path.match(/^\/api\/merchant\/crowdfunding\/([^/]+)$/u);
    if (storeItem && method === "GET") { send(res, 200, await service.getStore(await authenticate(req), decode(storeItem[1]))); return true; }
    if (storeItem && method === "PATCH") { send(res, 200, await service.updateDraft(await authenticate(req), decode(storeItem[1]), await readJsonBody(req))); return true; }

    if (path === "/api/admin/crowdfunding/reviews" && method === "GET") { send(res, 200, await service.reviewQueue(await authenticate(req))); return true; }
    const review = path.match(/^\/api\/admin\/crowdfunding\/([^/]+)\/review$/u);
    if (review && method === "POST") { send(res, 200, await service.review(await authenticate(req), decode(review[1]), await readJsonBody(req))); return true; }
    if (path === "/api/admin/community-settings") {
      if (method === "GET") { send(res, 200, await service.readSettings(await authenticate(req))); return true; }
      if (method === "PUT") { send(res, 200, await service.saveSettings(await authenticate(req), await readJsonBody(req))); return true; }
    }
    return false;
  };
}
