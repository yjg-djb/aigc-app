import type { IncomingMessage } from "node:http";

interface Dependencies<Principal> {
  authenticate(request: IncomingMessage): Promise<Principal>;
  authorize(principal: Principal, permission: string): Promise<unknown>;
}
// Legacy AI operation handlers also check the identity role and MFA. This guard
// adds the current database role assignment before any of those handlers run.
export function createManagementAiAuthorization<Principal>({ authenticate, authorize }: Dependencies<Principal>) {
  return async ({ req, url }: { req: IncomingMessage; url: URL }): Promise<false> => {
    const prefix = "/api/admin/operations/ai";
    if (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) {
      await authorize(await authenticate(req), req.method === "GET" || req.method === "HEAD" ? "platform.ai.read" : "platform.ai.manage");
    }
    return false;
  };
}
