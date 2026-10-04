import type { IncomingMessage, ServerResponse } from "node:http";
interface Principal {
  readonly accountId: string; readonly subject: string; readonly issuer: string; readonly email: string | null; readonly displayName: string; readonly avatarUrl: string | null;
  readonly role: "consumer" | "merchant" | "admin"; readonly assuranceLevel: "aal1" | "aal2" | null; readonly authenticationMethods: readonly { readonly method: string; readonly timestamp: number }[];
}
interface Service {
  readRefund(actor: Principal, id: unknown): Promise<unknown>; get(actor: Principal, id: unknown): Promise<unknown>;
  propose(actor: Principal, id: unknown, body: unknown, key: unknown): Promise<{ item: unknown; replayed: boolean }>;
  review(actor: Principal, id: unknown, body: unknown, key: unknown): Promise<{ item: unknown; replayed: boolean }>;
}

export function createRefundItemAllocationRoutes(deps: { service: Service; authenticate(req: IncomingMessage): Promise<Principal>;
  readJsonBody(req: IncomingMessage, maxBytes?: number): Promise<unknown>; send(res: ServerResponse, status: number, body: unknown): void }) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    const match = url.pathname.match(/^\/api\/admin\/refund-item-allocations\/(refunds|proposals)\/([^/]+)(?:\/(proposals|review))?$/u);
    if (!match) return false;
    const [, resource, rawId, action] = match, id = decodeURIComponent(rawId!);
    if (!(req.method === "GET" && !action) && !(req.method === "POST" && ((resource === "refunds" && action === "proposals") || (resource === "proposals" && action === "review")))) return false;
    const actor = await deps.authenticate(req); res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET") { deps.send(res, 200, await (resource === "refunds" ? deps.service.readRefund(actor, id) : deps.service.get(actor, id))); return true; }
    const body = await deps.readJsonBody(req, 48 * 1024), key = req.headers["idempotency-key"];
    const result = resource === "refunds" ? await deps.service.propose(actor, id, body, key) : await deps.service.review(actor, id, body, key);
    res.setHeader("X-Idempotency-Key", String(key).trim().toLowerCase()); res.setHeader("X-Idempotency-Replayed", String(result.replayed));
    deps.send(res, result.replayed || resource === "proposals" ? 200 : 201, result.item); return true;
  };
}
