import type { IncomingMessage, ServerResponse } from "node:http";

type Mutation = { readonly key: string; readonly result: { readonly item: unknown; readonly replayed: boolean } };
interface MessageService {
  summary(actor: string): Promise<unknown>; inbox(actor: string, params: URLSearchParams): Promise<unknown>; context(actor: string, params: URLSearchParams): Promise<unknown>;
  notice(actor: string, id: unknown): Promise<unknown>; detail(actor: string, id: unknown): Promise<unknown>;
  messages(actor: string, id: unknown, before: string | null): Promise<unknown>; getMessage(actor: string, id: unknown, messageId: unknown): Promise<unknown>;
  readAll(actor: string, body: unknown, header: unknown): Promise<Mutation>; open(actor: string, body: unknown, header: unknown): Promise<Mutation>;
  readNotice(actor: string, id: unknown, body: unknown, header: unknown): Promise<Mutation>;
  send(actor: string, id: unknown, body: unknown, header: unknown): Promise<Mutation>; readConversation(actor: string, id: unknown, body: unknown, header: unknown): Promise<Mutation>;
}
interface Dependencies {
  readonly service: MessageService;
  authenticate(req: IncomingMessage): Promise<{ readonly accountId: string }>;
  readJsonBody(req: IncomingMessage, maxBytes?: number): Promise<unknown>;
  send(res: ServerResponse, status: number, data: unknown): void;
}
export function createMessageCenterRoutes({ service, authenticate, readJsonBody, send }: Dependencies) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    if (!url.pathname.startsWith("/api/messages/")) return false;
    const actor = (await authenticate(req)).accountId, header = req.headers["idempotency-key"];
    res.setHeader("Cache-Control", "no-store, private");
    const path = url.pathname.slice("/api/messages".length);
    const mutation = ({ key, result }: Mutation) => {
      res.setHeader("X-Idempotency-Key", key); res.setHeader("X-Idempotency-Replayed", String(result.replayed)); send(res, 200, result.item);
    };
    if (path === "/summary" && req.method === "GET") { send(res, 200, await service.summary(actor)); return true; }
    if (path === "/inbox" && req.method === "GET") { send(res, 200, await service.inbox(actor, url.searchParams)); return true; }
    if (path === "/context" && req.method === "GET") { send(res, 200, await service.context(actor, url.searchParams)); return true; }
    if (path === "/read-all" && req.method === "PATCH") { mutation(await service.readAll(actor, await readJsonBody(req, 4096), header)); return true; }
    if (path === "/conversations" && req.method === "POST") { mutation(await service.open(actor, await readJsonBody(req, 8192), header)); return true; }
    const notice = path.match(/^\/notifications\/([^/]+)(\/read)?$/u);
    if (notice) {
      if (!notice[2] && req.method === "GET") { send(res, 200, await service.notice(actor, notice[1])); return true; }
      if (notice[2] && req.method === "PATCH") { mutation(await service.readNotice(actor, notice[1], await readJsonBody(req, 4096), header)); return true; }
    }
    const conversation = path.match(/^\/conversations\/([^/]+)(?:\/(messages|read)(?:\/([^/]+))?)?$/u);
    if (!conversation) return false;
    const id = conversation[1];
    if (!conversation[2] && req.method === "GET") { send(res, 200, await service.detail(actor, id)); return true; }
    if (conversation[2] === "messages" && req.method === "GET") {
      send(res, 200, conversation[3] ? await service.getMessage(actor, id, conversation[3]) : await service.messages(actor, id, url.searchParams.get("before"))); return true;
    }
    if (conversation[3]) return false;
    if (conversation[2] === "messages" && req.method === "POST") { mutation(await service.send(actor, id, await readJsonBody(req, 8192), header)); return true; }
    if (conversation[2] === "read" && req.method === "PATCH") { mutation(await service.readConversation(actor, id, await readJsonBody(req, 4096), header)); return true; }
    return false;
  };
}
