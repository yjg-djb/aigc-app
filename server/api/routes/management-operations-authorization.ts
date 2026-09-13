import type { IncomingMessage } from "node:http";

const groups = [
  ["/api/admin/after-sales", "platform.after_sales"],
  ["/api/admin/refund-inventory", "platform.after_sales"],
  ["/api/admin/settlement-batches", "platform.finance"],
  ["/api/admin/settlement-reconciliations", "platform.finance"],
  ["/api/admin/settlement-adjustments", "platform.finance"],
  ["/api/admin/payment-operations", "platform.finance"],
  ["/api/admin/payment-anomalies", "platform.finance"],
  ["/api/admin/wechatpay-refunds", "platform.finance"],
  ["/api/admin/alipay-refunds", "platform.finance"],
] as const;

// Run before the legacy handlers: identity admin status alone is not a finance
// or after-sales authorization. Existing MFA and business checks still run.
export function createManagementOperationsAuthorization<P>({ authenticate, authorize }: {
  authenticate(req: IncomingMessage): Promise<P>;
  authorize(principal: P, permission: string): Promise<unknown>;
}) {
  return async ({ req, url }: { req: IncomingMessage; url: URL }): Promise<false> => {
    const group = groups.find(([prefix]) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`));
    if (group) await authorize(await authenticate(req), `${group[1]}.${req.method === "GET" || req.method === "HEAD" ? "read" : "manage"}`);
    return false;
  };
}
