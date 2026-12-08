import type { IncomingMessage, ServerResponse } from "node:http";

interface StoreInboxRouteService {
  listConversations(principal: unknown, query: { readonly filter?: unknown; readonly q?: unknown; readonly limit?: unknown }): Promise<unknown>;
  getThread(principal: unknown, conversationId: string, before: unknown): Promise<unknown>;
  sendReply(principal: unknown, conversationId: string, body: unknown, headerKey: unknown): Promise<{ readonly item: unknown; readonly replayed: boolean }>;
  markRead(principal: unknown, conversationId: string, body: unknown): Promise<unknown>;
  openOrderConversation(principal: unknown, body: unknown, headerKey: unknown): Promise<{ readonly item: unknown; readonly replayed: boolean }>;
}

interface Context {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
}

interface Dependencies {
  readonly service: StoreInboxRouteService;
  authenticate(req: IncomingMessage): Promise<unknown>;
  readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}

export function createStoreInboxRoutes({ service, authenticate, readJsonBody, send }: Dependencies) {
  return async ({ req, res, url }: Context): Promise<boolean> => {
    if (url.pathname === "/api/merchant/inbox/conversations" && req.method === "GET") {
      const principal = await authenticate(req);
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.listConversations(principal, {
        filter: url.searchParams.get("filter"),
        q: url.searchParams.get("q"),
        limit: url.searchParams.get("limit"),
      }));
      return true;
    }

    if (url.pathname === "/api/merchant/inbox/conversations/open-order" && req.method === "POST") {
      const principal = await authenticate(req);
      const key = req.headers["idempotency-key"];
      const result = await service.openOrderConversation(principal, await readJsonBody(req), key);
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, result.replayed ? 200 : 201, result.item);
      return true;
    }

    const messagesMatch = url.pathname.match(/^\/api\/merchant\/inbox\/conversations\/([^/]+)\/messages$/u);
    if (messagesMatch && req.method === "GET") {
      const principal = await authenticate(req);
      res.setHeader("Cache-Control", "no-store");
      send(res, 200, await service.getThread(
        principal,
        decodeURIComponent(messagesMatch[1] || ""),
        url.searchParams.get("before"),
      ));
      return true;
    }

    if (messagesMatch && req.method === "POST") {
      const principal = await authenticate(req);
      const key = req.headers["idempotency-key"];
      const result = await service.sendReply(
        principal,
        decodeURIComponent(messagesMatch[1] || ""),
        await readJsonBody(req),
        key,
      );
      res.setHeader("X-Idempotency-Replayed", result.replayed ? "true" : "false");
      send(res, result.replayed ? 200 : 201, result.item);
      return true;
    }

    const readMatch = url.pathname.match(/^\/api\/merchant\/inbox\/conversations\/([^/]+)\/read$/u);
    if (readMatch && req.method === "POST") {
      const principal = await authenticate(req);
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch {
        body = {};
      }
      send(res, 200, await service.markRead(principal, decodeURIComponent(readMatch[1] || ""), body));
      return true;
    }

    return false;
  };
}
