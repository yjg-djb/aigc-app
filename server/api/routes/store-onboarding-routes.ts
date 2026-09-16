import type { IncomingMessage, ServerResponse } from "node:http";

/** Exact route; authentication and ownership remain mandatory before application access. */
export function isStoreOnboardingRequest(req: Pick<IncomingMessage, "url" | "method">) {
  return new URL(req.url ?? "/", "http://api.internal").pathname === "/api/merchant/onboarding" && (req.method === "GET" || req.method === "POST");
}
export function createStoreOnboardingRoutes<P>(deps: {
  authenticate(req: IncomingMessage): Promise<P>;
  read(principal: P): Promise<unknown>;
  submit(principal: P, body: unknown, key: unknown): Promise<unknown>;
  readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, body: unknown): unknown;
}) {
  return async ({ req, res }: { req: IncomingMessage; res: ServerResponse }) => {
    if (!isStoreOnboardingRequest(req)) return false;
    const principal = await deps.authenticate(req);
    const result = req.method === "GET" ? await deps.read(principal) : await deps.submit(principal, await deps.readJsonBody(req), req.headers["idempotency-key"]);
    res.setHeader("Cache-Control", "no-store");
    deps.send(res, 200, result); return true;
  };
}
