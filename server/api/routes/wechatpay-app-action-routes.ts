import type { IncomingMessage, ServerResponse } from "node:http";

interface Principal { readonly accountId: string; }
interface Dependencies<P extends Principal> {
  readonly service: { read(principal: P, orderId: unknown, key: unknown): Promise<unknown> };
  authenticate(req: IncomingMessage): Promise<P>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}
/** Candidate route only: explicitly compose in tests; not registered with the main router/API manifest. */
export function createWechatpayAppActionRoutes<P extends Principal>({ service, authenticate, send }: Dependencies<P>) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    const match = url.pathname.match(/^\/api\/orders\/([0-9a-f-]{36})\/payment-intents\/by-idempotency\/([0-9a-f-]{36})\/app-action$/u);
    if (!match || req.method !== "GET") return false;
    // Also cover authentication, invalid query and service errors; signing credentials must not be cached.
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache");
    const principal = await authenticate(req);
    if (url.search) throw Object.assign(new Error("支付参数读取不接受查询参数"), { statusCode: 400, code: "PAYMENT_ACTION_QUERY_INVALID", expose: true });
    send(res, 200, await service.read(principal, match[1]!, match[2]!));
    return true;
  };
}
