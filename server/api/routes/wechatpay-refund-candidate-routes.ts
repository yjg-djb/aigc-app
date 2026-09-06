import type { IncomingMessage, ServerResponse } from "node:http";
import { createWechatpayRefundNotificationRoutes } from "./wechatpay-refund-notification-routes.ts";

interface Principal { readonly accountId: string; readonly role: "consumer" | "merchant" | "admin"; readonly assuranceLevel: "aal1" | "aal2" | null; }
interface Dependencies<P extends Principal> {
  readonly candidate: { readonly notifications: Parameters<typeof createWechatpayRefundNotificationRoutes>[0]["service"]; readonly admin: {
    prepare(principal: P, afterSaleId: string, key: string): Promise<unknown>;
    list(principal: P, limit: number): Promise<unknown>;
    read(principal: P, refundId: string): Promise<unknown>;
    recheck(principal: P, refundId: string, key: string, note: string): Promise<unknown>;
  } };
  authenticate(req: IncomingMessage): Promise<P>;
  readJsonBody(req: IncomingMessage): Promise<unknown>;
  send(res: ServerResponse, status: number, payload: unknown): void;
}
const invalid = () => Object.assign(new Error("退款候选请求格式无效"), { code: "WECHATPAY_REFUND_CANDIDATE_INPUT_INVALID", statusCode: 400, expose: true });
/** Explicit admin + webhook assembly. Never registered with the main router by this factory. */
export function createWechatpayRefundCandidateRoutes<P extends Principal>({ candidate, authenticate, readJsonBody, send }: Dependencies<P>) {
  const notifications = createWechatpayRefundNotificationRoutes({ service: candidate.notifications });
  return async (context: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    if (await notifications(context)) return true;
    const { req, res, url } = context;
    const prepare = /^\/api\/admin\/after-sales\/([0-9a-f-]{36})\/wechatpay-refund$/u.exec(url.pathname);
    const item = /^\/api\/admin\/wechatpay-refunds\/([0-9a-f-]{36})(\/recheck)?$/u.exec(url.pathname);
    const list = url.pathname === "/api/admin/wechatpay-refunds";
    if (!(list && req.method === "GET") && !(prepare && req.method === "POST") && !(item && ((!item[2] && req.method === "GET") || (item[2] && req.method === "POST")))) return false;
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache");
    const principal = await authenticate(req);
    if (principal.role !== "admin" || principal.assuranceLevel !== "aal2") throw Object.assign(new Error("退款管理需要管理员双重验证"), { statusCode: 403, code: "WECHATPAY_REFUND_ADMIN_REQUIRED", expose: true });
    if (list) {
      if ([...url.searchParams.keys()].some(key => key !== "limit") || url.searchParams.getAll("limit").length > 1) throw invalid();
      const limit = url.searchParams.get("limit") ?? "20";
      if (!/^[1-9][0-9]?$/u.test(limit) || Number(limit) > 50) throw invalid();
      send(res, 200, await candidate.admin.list(principal, Number(limit))); return true;
    }
    if (url.search) throw invalid();
    if (req.method === "GET") { send(res, 200, await candidate.admin.read(principal, item![1]!)); return true; }
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string") throw invalid();
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
    const value = body as Record<string, unknown>;
    if (prepare) {
      if (Object.keys(value).length) throw invalid();
      send(res, 200, await candidate.admin.prepare(principal, prepare[1]!, key));
    } else {
      if (Object.keys(value).some(name => name !== "note") || typeof value.note !== "string") throw invalid();
      send(res, 202, await candidate.admin.recheck(principal, item![1]!, key, value.note));
    }
    return true;
  };
}
