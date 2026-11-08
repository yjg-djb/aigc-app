import type { IncomingMessage, ServerResponse } from "node:http";

// The api layer imports only the api layer: the principal (P) is opaque here and the service is the structural surface
// this route calls; the composition root passes the orchestration service and the account principal.
export interface ViewingHistoryRouteService<P> {
  list(principal: P, query: { readonly type: unknown; readonly cursor: unknown; readonly limit: unknown }): Promise<unknown>;
  clear(principal: P): Promise<unknown>;
  record(principal: P, type: string, id: string): Promise<unknown>;
  remove(principal: P, type: string, id: string): Promise<unknown>;
}
interface Dependencies<P> {
  readonly service: ViewingHistoryRouteService<P>;
  authenticate(req: IncomingMessage): Promise<P>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}

/** GET/DELETE /api/me/viewing-history and PUT/DELETE /api/me/viewing-history/:type/:id (approved UI items C, H5). */
export function createViewingHistoryRoutes<P>({ service, authenticate, send }: Dependencies<P>) {
  return async ({ req, res, url }: { readonly req: IncomingMessage; readonly res: ServerResponse; readonly url: URL }): Promise<boolean> => {
    if (url.pathname === "/api/me/viewing-history") {
      if (req.method === "GET") {
        send(res, 200, await service.list(await authenticate(req), {
          type: url.searchParams.get("type"), cursor: url.searchParams.get("cursor"), limit: url.searchParams.get("limit") }));
        return true;
      }
      if (req.method === "DELETE") { send(res, 200, await service.clear(await authenticate(req))); return true; }
      return false;
    }
    const entry = url.pathname.match(/^\/api\/me\/viewing-history\/([^/]+)\/([^/]+)$/u);
    if (entry && req.method === "PUT") {
      send(res, 200, await service.record(await authenticate(req), decodeURIComponent(entry[1]!), decodeURIComponent(entry[2]!)));
      return true;
    }
    if (entry && req.method === "DELETE") {
      send(res, 200, await service.remove(await authenticate(req), decodeURIComponent(entry[1]!), decodeURIComponent(entry[2]!)));
      return true;
    }
    return false;
  };
}
