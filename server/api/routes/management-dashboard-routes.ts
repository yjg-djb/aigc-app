import type { IncomingMessage, ServerResponse } from "node:http";

interface Dependencies<Principal> {
  service: { merchant(principal: Principal, storeId: string | null): Promise<unknown> };
  authenticate(req: IncomingMessage): Promise<Principal>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}
export function createManagementDashboardRoutes<Principal>({ service, authenticate, send }: Dependencies<Principal>) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    if (url.pathname !== "/api/merchant/overview" || req.method !== "GET") return false;
    const principal = await authenticate(req);
    send(res, 200, await service.merchant(principal, url.searchParams.get("store_id")));
    return true;
  };
}
