import { clearTimeout, setTimeout } from "node:timers";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { createDesignerPurchaseService } from "../../candidates/designer-purchase-service.ts";
import { readJsonBody, send } from "../http.mjs";

const scheduleTimeout: (handler: () => void, timeoutMs: number) => NodeJS.Timeout = setTimeout;

const codes = new Set([
  ...["INPUT_INVALID", "IDEMPOTENCY_CONFLICT", "QUOTE_CHANGED", "SELECTION_EXISTS", "LIMIT_REACHED", "VERSION_CONFLICT", "SCHEMA_REQUIRED"].map(code => `AI_DESIGNER_CART_${code}`),
  "AI_PRIVATE_RESULT_INPUT_INVALID", "AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE", "AI_DESIGNER_ORDER_CONSUMER_REQUIRED", "AI_DESIGNER_ORDER_OWNER_UNAVAILABLE",
  ...["INPUT_INVALID", "SOURCE_UNAVAILABLE", "SOURCE_CONFLICT", "VERSION_UNAVAILABLE", "VERSION_CONFLICT", "PRODUCT_UNAVAILABLE",
    "VARIANT_REQUIRED", "VARIANT_UNAVAILABLE", "QUANTITY_INVALID", "STOCK_SHORTAGE", "AMOUNT_INVALID", "CURRENCY_UNSUPPORTED", "RULES_INVALID", "RULES_REQUIRED"]
    .map(code => `AI_DESIGNER_PURCHASE_${code}`), "AI_DESIGNER_MERCHANT_SOURCE_REQUIRED",
]);
export function createDesignerPurchaseRoutes(options: {
  authenticate(req: IncomingMessage): Promise<Parameters<ReturnType<typeof createDesignerPurchaseService>["context"]>[0]>;
  service: ReturnType<typeof createDesignerPurchaseService>;
}) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    const action = url.pathname === "/api/ai/designer/purchase-context" ? "context" : url.pathname === "/api/ai/designer/purchase-quote" ? "quote"
      : url.pathname === "/api/ai/designer/purchase-product" ? "product" : url.pathname === "/api/ai/designer/purchase-cart" ? "cart" : url.pathname === "/api/ai/designer/purchase-summary" ? "summary" : null;
    if (!action) return false;
    res.setHeader("Cache-Control", "no-store"); res.setHeader("Pragma", "no-cache"); res.setHeader("X-Content-Type-Options", "nosniff");
    const controller = new AbortController(), stop = () => controller.abort();
    req.once("aborted", stop); res.once("close", stop);
    if (req.aborted || res.destroyed) stop();
    const timer = scheduleTimeout(() => {
      stop();
      if (!res.destroyed && !res.writableEnded) send(res, 504, { code: "DESIGNER_PURCHASE_TIMEOUT", message: "准备购买超时，请重新获取。" });
      if (!req.complete) req.destroy();
    }, 20000); timer.unref();
    let authenticated = false;
    const invalid = (status: number) => send(res, status, { code: "DESIGNER_PURCHASE_REQUEST_INVALID", message: "购买请求格式不正确。" });
    try {
      const principal = await options.authenticate(req); authenticated = true; controller.signal.throwIfAborted();
      if (principal.accountDomain !== "consumer") { invalid(403); return true; }
      if (req.method !== "POST") { invalid(405); return true; }
      if (url.search) { invalid(400); return true; }
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(req.headers["content-type"] ?? "")) { invalid(415); return true; }
      if (Number(req.headers["content-length"]) > 8192) { invalid(413); return true; }
      let body: unknown;
      try { body = await readJsonBody(req, 8192); } catch (error) {
        if (error instanceof SyntaxError) { invalid(400); return true; }
        if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 413) { invalid(413); return true; }
        throw error;
      }
      controller.signal.throwIfAborted();
      const result = await options.service[action](principal, body, controller.signal);
      controller.signal.throwIfAborted(); send(res, 200, { [action]: result });
    } catch (error) {
      if (!res.destroyed && !res.writableEnded) {
        const e = error && typeof error === "object" ? error as { code?: unknown; statusCode?: unknown } : {};
        const known = typeof e.code === "string" && codes.has(e.code) && typeof e.statusCode === "number" &&
          e.statusCode >= 400 && (e.statusCode < 500 || ["AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE", "AI_DESIGNER_CART_SCHEMA_REQUIRED"].includes(e.code) && e.statusCode === 503);
        const auth = !authenticated && (e.statusCode === 401 || e.statusCode === 403);
        send(res, known || auth ? Number(e.statusCode) : 500, { code: auth ? "DESIGNER_PURCHASE_AUTH_REQUIRED" : known ? e.code : "DESIGNER_PURCHASE_INTERNAL_ERROR", message: "暂时无法准备购买，请重新获取作品和报价。" });
      }
    } finally { clearTimeout(timer); req.removeListener("aborted", stop); res.removeListener("close", stop); }
    return true;
  };
}
