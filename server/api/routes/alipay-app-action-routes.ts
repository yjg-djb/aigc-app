import type { IncomingMessage, ServerResponse } from "node:http";

interface Principal { readonly accountId: string; }
interface Dependencies<P extends Principal, Result> {
  readonly service: { read(principal: P, orderId: unknown, key: unknown): Promise<Result> };
  /** Must enforce the existing session and current-account policy, not merely decode a token. */
  authenticate(req: IncomingMessage): Promise<P>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}
/** Candidate-only, provider-specific path; no main router/API manifest registration. */
export function createAlipayAppActionRoutes<P extends Principal, Result>({ service, authenticate, send }: Dependencies<P, Result>) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    const match = url.pathname.match(/^\/api\/orders\/([0-9a-f-]{36})\/payment-intents\/by-idempotency\/([0-9a-f-]{36})\/alipay-app-action$/u);
    if (!match || req.method !== "GET") return false;
    // Authentication/query/service failures must also carry no-store headers.
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache");
    const principal = await authenticate(req);
    if (url.search) throw Object.assign(new Error("支付参数读取不接受查询参数"), { statusCode: 400, code: "PAYMENT_ACTION_QUERY_INVALID", expose: true });
    send(res, 200, await service.read(principal, match[1]!, match[2]!));
    return true;
  };
}
