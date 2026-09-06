import type { IncomingMessage, ServerResponse } from "node:http";
import { setTimeout, clearTimeout } from "node:timers";

interface Dependencies {
  readonly service: { receive(input: { provider: "wechatpay"; rawBody: Buffer; headers: IncomingMessage["headers"] }): Promise<unknown> };
}
const failure = (statusCode: number) => Object.assign(new Error("退款通知接收失败"), { statusCode });
async function rawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  const timer = setTimeout(() => req.destroy(failure(408)), 4000);
  try {
    for await (const chunk of req) {
      const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += value.length;
      if (size > 1_048_576 || chunks.length >= 4096) throw failure(413);
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally { clearTimeout(timer); }
}
/** Candidate route only; acknowledge durable receipt, not business completion. */
export function createWechatpayRefundNotificationRoutes({ service }: Dependencies) {
  return async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }): Promise<boolean> => {
    if (url.pathname !== "/api/payments/refunds/provider-events/wechatpay" || req.method !== "POST") return false;
    res.setHeader("Cache-Control", "no-store");
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        (async () => service.receive({ provider: "wechatpay", rawBody: await rawBody(req), headers: req.headers }))(),
        new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(failure(503)), 4500); }),
      ]);
      res.statusCode = 204; res.end();
    } catch (error) {
      const code = error && typeof error === "object" && "statusCode" in error ? Number(error.statusCode) : 500;
      res.statusCode = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ code: "FAIL", message: "退款通知未确认接收" }));
    } finally { if (deadline) clearTimeout(deadline); }
    return true;
  };
}
