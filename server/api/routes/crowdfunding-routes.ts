import type { IncomingMessage, ServerResponse } from "node:http";

// The api layer imports only the api layer: the principal (P) is opaque here and the service is the structural surface
// this route calls; the composition root passes the orchestration service and the account principal.
export interface CrowdfundingRouteService<P> {
  listPublic(principal: P | null, query: { readonly filter: unknown; readonly cursor: unknown; readonly limit: unknown }): Promise<unknown>;
  getPublic(principal: P | null, id: string): Promise<unknown>;
  reserve(principal: P, id: string, body: unknown): Promise<unknown>;
  myReservations(principal: P): Promise<unknown>;
  listStore(principal: P): Promise<unknown>;
  createDraft(principal: P, body: unknown, rawKey: unknown): Promise<{ readonly replayed: boolean; readonly item: unknown }>;
  getStore(principal: P, id: string): Promise<unknown>;
  updateDraft(principal: P, id: string, body: unknown): Promise<unknown>;
  submit(principal: P, id: string, body: unknown): Promise<unknown>;
  withdraw(principal: P, id: string, body: unknown): Promise<unknown>;
  endEarly(principal: P, id: string, body: unknown): Promise<unknown>;
  price(principal: P, id: string, body: unknown): Promise<unknown>;
  reviewQueue(principal: P, status?: unknown): Promise<unknown>;
  review(principal: P, id: string, body: unknown): Promise<unknown>;
  cancel(principal: P, id: string, body: unknown): Promise<unknown>;
  readSettings(principal: P): Promise<unknown>;
  saveSettings(principal: P, body: unknown): Promise<unknown>;
}
interface Dependencies<P> {
  readonly service: CrowdfundingRouteService<P>;
  authenticate(req: IncomingMessage): Promise<P>;
  optionalAuthenticate(req: IncomingMessage): Promise<P | null>;
  readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}

/** Crowdfunding phase 1 (user-approved 2026-11-04): public reads, reservations, the store back office, platform review and settings. */
export function createCrowdfundingRoutes<P>({ service, authenticate, optionalAuthenticate, readJsonBody, send }: Dependencies<P>) {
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

    if (path === "/api/admin/crowdfunding/reviews" && method === "GET") {
      const status = url.searchParams.get("status");
      send(res, 200, await (status ? service.reviewQueue(await authenticate(req), status) : service.reviewQueue(await authenticate(req))));
      return true;
    }
    const review = path.match(/^\/api\/admin\/crowdfunding\/([^/]+)\/review$/u);
    if (review && method === "POST") { send(res, 200, await service.review(await authenticate(req), decode(review[1]), await readJsonBody(req))); return true; }
    const cancel = path.match(/^\/api\/admin\/crowdfunding\/([^/]+)\/cancel$/u);
    if (cancel && method === "POST") { send(res, 200, await service.cancel(await authenticate(req), decode(cancel[1]), await readJsonBody(req))); return true; }
    if (path === "/api/admin/community-settings") {
      if (method === "GET") { send(res, 200, await service.readSettings(await authenticate(req))); return true; }
      if (method === "PUT") { send(res, 200, await service.saveSettings(await authenticate(req), await readJsonBody(req))); return true; }
    }
    return false;
  };
}
