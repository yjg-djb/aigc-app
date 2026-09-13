import type { IncomingMessage, ServerResponse } from "node:http";
interface Service<P> { contentSettings(p: P): Promise<unknown>; updateContentSettings(p: P, body: unknown, key: unknown): Promise<unknown>; users(p: P, q: URLSearchParams): Promise<unknown>; user(p: P, id: string): Promise<unknown>; publications(p: P, q: URLSearchParams): Promise<unknown>; mutate(p: P, id: string, body: unknown, key: unknown): Promise<unknown> }
export function createPlatformSupervisionRoutes<P>({ service, authenticate, readJsonBody, send }: { service: Service<P>; authenticate(req: IncomingMessage): Promise<P>; readJsonBody(req: IncomingMessage): Promise<unknown>; send(res: ServerResponse, status: number, body: unknown): void }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    if(url.pathname === "/api/admin/content-settings") {
      if(req.method === "GET") { send(res,200,await service.contentSettings(await authenticate(req))); return true; }
      if(req.method === "PATCH") { send(res,200,await service.updateContentSettings(await authenticate(req),await readJsonBody(req),req.headers["idempotency-key"])); return true; }
      return false;
    }
    if (url.pathname === "/api/admin/users" && req.method === "GET") { send(res, 200, await service.users(await authenticate(req), url.searchParams)); return true; }
    if (url.pathname === "/api/admin/content-publications" && req.method === "GET") { send(res, 200, await service.publications(await authenticate(req), url.searchParams)); return true; }
    const match = url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/u);
    if (!match) return false;
    if (req.method === "GET") { send(res, 200, await service.user(await authenticate(req), decodeURIComponent(match[1]!))); return true; }
    if (req.method === "PATCH") { send(res, 200, await service.mutate(await authenticate(req), decodeURIComponent(match[1]!), await readJsonBody(req), req.headers["idempotency-key"])); return true; }
    return false;
  };
}
