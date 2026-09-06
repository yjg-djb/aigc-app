import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, it, vi } from "vitest";
import { createWechatpayRefundNotificationRoutes } from "../../server/api/routes/wechatpay-refund-notification-routes.ts";

function context(body = Buffer.from('{"synthetic":true}')) {
  const req = Object.assign(Readable.from([body]), { method: "POST", headers: {} }) as IncomingMessage;
  const response = { statusCode: 0, setHeader: vi.fn(), end: vi.fn() };
  return { req, res: response as unknown as ServerResponse, response, url: new URL("https://merchant.example.test/api/payments/refunds/provider-events/wechatpay") };
}
it("returns empty 204 only after durable receipt, preserving original bytes", async () => {
  const c = context(); let release!: () => void;
  const receive = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
  const result = createWechatpayRefundNotificationRoutes({ service: { receive } })(c);
  await vi.waitFor(() => expect(receive).toHaveBeenCalledOnce()); expect(c.response.end).not.toHaveBeenCalled();
  expect(receive.mock.calls[0]).toEqual([{ provider: "wechatpay", rawBody: Buffer.from('{"synthetic":true}'), headers: {} }]);
  release(); expect(await result).toBe(true); expect(c.response.statusCode).toBe(204); expect(c.response.end).toHaveBeenCalledWith();
});
it.each([401, 409, 500])("returns failure and no internal error detail for status %i", statusCode => (async () => {
  const c = context(), receive = vi.fn(async () => { throw Object.assign(new Error("Synthetic secret must not escape"), { statusCode }); });
  await createWechatpayRefundNotificationRoutes({ service: { receive } })(c);
  expect(c.response.statusCode).toBe(statusCode); expect(c.response.end).toHaveBeenCalledWith(JSON.stringify({ code: "FAIL", message: "退款通知未确认接收" }));
})());
it("rejects oversized raw bodies before invoking notification verification", async () => {
  const c = context(Buffer.alloc(1_048_577)), receive = vi.fn();
  await createWechatpayRefundNotificationRoutes({ service: { receive } })(c); expect(c.response.statusCode).toBe(413); expect(receive).not.toHaveBeenCalled();
});
it("leaves unrelated methods and paths outside the candidate route", async () => {
  const c = context(), receive = vi.fn(); c.req.method = "GET";
  expect(await createWechatpayRefundNotificationRoutes({ service: { receive } })(c)).toBe(false); expect(receive).not.toHaveBeenCalled();
});
it("returns retryable failure by the callback deadline instead of acknowledging an unfinished durable write", async () => {
  vi.useFakeTimers();
  try {
    const c = context(), receive = vi.fn(() => new Promise<void>(() => {}));
    const result = createWechatpayRefundNotificationRoutes({ service: { receive } })(c);
    await vi.advanceTimersByTimeAsync(4500); await result;
    expect(c.response.statusCode).toBe(503); expect(c.response.end).not.toHaveBeenCalledWith();
  } finally { vi.useRealTimers(); }
});
