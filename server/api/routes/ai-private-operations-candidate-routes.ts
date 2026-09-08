import type { IncomingMessage, ServerResponse } from "node:http";
import type { PrivateOwnershipBlockPage } from "../../context/ai-private-operations.ts";

interface Principal { readonly accountId: string; readonly role: string; readonly assuranceLevel: string | null; }
interface Dependencies<P extends Principal> {
  readonly operations: {
    ownershipBlocks(principal: P, limit: number, after: string | null): Promise<PrivateOwnershipBlockPage>;
    list(principal: P, limit: number, after: string | null): Promise<unknown>;
    read(principal: P, id: string): Promise<unknown>;
    review(principal: P, id: string, key: string, revision: string, note: string): Promise<unknown>;
  };
  authenticate(req: IncomingMessage): Promise<P>; readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}
const invalid = () => Object.assign(new Error("私有任务复核请求格式无效"), { code: "AI_PRIVATE_OPERATIONS_INPUT_INVALID", statusCode: 400, expose: true });
/** Explicit candidate routes only. The main API does not register this factory. */
export function createPrivateOperationsCandidateRoutes<P extends Principal>({ operations, authenticate, readJsonBody, send }: Dependencies<P>) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    const list = url.pathname === "/api/admin/ai-private-recovery";
    const ownership = url.pathname === "/api/admin/ai-private-recovery/ownership-blocks";
    const item = /^\/api\/admin\/ai-private-recovery\/([0-9a-f-]{36})(\/reviews)?$/u.exec(url.pathname);
    if (!((list || ownership) && req.method === "GET") && !(item && ((!item[2] && req.method === "GET") || (item[2] && req.method === "POST")))) return false;
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache");
    const principal = await authenticate(req);
    if (principal.role !== "admin" || principal.assuranceLevel !== "aal2") throw Object.assign(new Error("私有任务复核需要管理员双重验证"), { code: "AI_PRIVATE_OPERATIONS_ADMIN_REQUIRED", statusCode: 403, expose: true });
    if (list || ownership) {
      if ([...url.searchParams.keys()].some(key => !["limit", "after"].includes(key)) || url.searchParams.getAll("limit").length > 1 || url.searchParams.getAll("after").length > 1) throw invalid();
      const limit = url.searchParams.get("limit") ?? "20";
      if (!/^[1-9][0-9]?$/u.test(limit) || Number(limit) > 50) throw invalid();
      send(res, 200, await (ownership ? operations.ownershipBlocks(principal, Number(limit), url.searchParams.get("after")) : operations.list(principal, Number(limit), url.searchParams.get("after")))); return true;
    }
    if (url.search) throw invalid();
    if (req.method === "GET") { send(res, 200, await operations.read(principal, item![1]!)); return true; }
    const key = req.headers["idempotency-key"], body = await readJsonBody(req);
    if (typeof key !== "string" || !body || typeof body !== "object" || Array.isArray(body)) throw invalid();
    const value = body as Record<string, unknown>;
    if (Object.keys(value).some(name => !["revision", "note"].includes(name)) || typeof value.revision !== "string" || typeof value.note !== "string") throw invalid();
    send(res, 200, await operations.review(principal, item![1]!, key, value.revision, value.note)); return true;
  };
}
