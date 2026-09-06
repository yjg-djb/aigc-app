import type { IncomingMessage } from "node:http";
import { createPaymentRoutes } from "./payment-routes.ts";
import { createAlipayAppActionRoutes } from "./alipay-app-action-routes.ts";

type PaymentDependencies = Parameters<typeof createPaymentRoutes>[0];
type Principal = Awaited<ReturnType<PaymentDependencies["authenticate"]>>;
type Dependencies = Omit<PaymentDependencies, "service"> & {
  readonly candidate: { readonly service: PaymentDependencies["service"]; readonly actions: { read(principal: Principal, orderId: unknown, key: unknown): Promise<unknown> } };
};
const invalid = () => Object.assign(new Error("支付宝通知请求无效"), { statusCode: 400, code: "ALIPAY_NOTIFICATION_INVALID", expose: true });
async function rawNotification(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += value.length;
    if (size > 65536 || chunks.length >= 1024) throw invalid(); chunks.push(value);
  }
  if (!size) throw invalid(); return Buffer.concat(chunks);
}
/** Explicit candidate assembly. The Alipay callback needs plain success after durable handling, not JSON. */
export function createAlipayPaymentCandidateRoutes(dependencies: Dependencies) {
  const payments = createPaymentRoutes({ ...dependencies, service: dependencies.candidate.service });
  const actions = createAlipayAppActionRoutes({ ...dependencies, service: dependencies.candidate.actions });
  return async (context: Parameters<typeof payments>[0]): Promise<boolean> => {
    const { req, res, url } = context;
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache");
    if (url.pathname === "/api/payments/provider-events/alipay" && req.method === "POST") {
      if (url.search) throw invalid();
      // Provider authentication uses the original signed form; never require a consumer session for a callback.
      await dependencies.candidate.service.webhook("alipay", await rawNotification(req), req.headers);
      res.statusCode = 200; res.setHeader("Content-Type", "text/plain; charset=utf-8"); res.end("success"); return true;
    }
    return await actions(context) || await payments(context);
  };
}
