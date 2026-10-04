// @vitest-environment node
import { createServer, request } from "node:http";
import { expect, it, vi } from "vitest";
import { createDesignerOrderIntentRoutes } from "../../server/api/routes/designer-order-intent-routes.ts";

const key = "b2400000-0000-4000-8000-000000000001";
const otherKey = "b2400000-0000-4000-8000-000000000002";
const principal = { accountId: "b2400000-0000-4000-8000-000000000003", accountDomain: "consumer" as const };
type Options = Parameters<typeof createDesignerOrderIntentRoutes<typeof principal>>[0];
type Invalidate = (actor: typeof principal, inputKey: unknown, signal: AbortSignal) => Promise<unknown>;
function service(invalidate: Invalidate) {
  return {
    invalidate: vi.fn(invalidate),
    prepare: vi.fn(async () => { throw Error("Unexpected prepare"); }),
    commit: vi.fn(async () => { throw Error("Unexpected commit"); }),
    inspect: vi.fn(async () => { throw Error("Unexpected inspect"); }),
    recent: vi.fn(async () => { throw Error("Unexpected recent"); }),
  };
}
async function harness(options: Options, run: (url: string) => Promise<void>) {
  const route = createDesignerOrderIntentRoutes(options);
  const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://localhost") }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing local address");
  try { await run(`http://127.0.0.1:${address.port}/api/ai/designer/order-intents/${key}/invalidate`); }
  finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}
const post = (url: string, body = "{}", inputKey = key) => fetch(url, {
  method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": inputKey }, body,
});
const failure = (code: string, statusCode: number) => Object.assign(Error("private provider details"), { code, statusCode });

it.each(["prepared", "invalidated", "expired", "resolved"])("returns the authoritative %s receipt for the exact original key", async state => {
  const intent = { idempotencyKey: key, state, order: state === "resolved" ? { orderId: otherKey, orderNo: "SYNTHETIC-24", status: "pending_payment", paymentStatus: "unpaid" } : null, expiresAt: "2026-10-04T00:30:00.000Z" };
  const api = service(async () => intent);
  await harness({ authenticate: async () => principal, service: api }, async url => {
    const response = await post(url);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ intent });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(api.invalidate).toHaveBeenCalledExactlyOnceWith(principal, key, expect.any(AbortSignal));
    expect(api.prepare).not.toHaveBeenCalled(); expect(api.commit).not.toHaveBeenCalled();
  });
});

it.each(["GET", "PUT", "DELETE"])("does not invalidate through %s", async method => {
  const api = service(async () => null);
  await harness({ authenticate: async () => principal, service: api }, async url => {
    const response = await fetch(url, { method });
    expect(response.status).toBe(405); expect(await response.json()).toMatchObject({ code: "DESIGNER_ORDER_HTTP_METHOD" });
    expect(api.invalidate).not.toHaveBeenCalled();
  });
});
it.each(["null", "[]", '{"state":"invalidated"}', '{"reason":"changed"}', '{"reviewVersion":"abc"}'])("rejects caller-selected invalidation data %s", async body => {
  const api = service(async () => null);
  await harness({ authenticate: async () => principal, service: api }, async url => {
    const response = await post(url, body);
    expect(response.status).toBe(400); expect(await response.json()).toMatchObject({ code: "DESIGNER_ORDER_HTTP_INVALIDATE_BODY" });
    expect(api.invalidate).not.toHaveBeenCalled(); expect(api.prepare).not.toHaveBeenCalled();
  });
});
it("requires the original key in the header and rejects query-supplied instructions", async () => {
  const api = service(async () => null);
  await harness({ authenticate: async () => principal, service: api }, async url => {
    const wrongKey = await post(url, "{}", otherKey);
    expect(wrongKey.status).toBe(400); expect(await wrongKey.json()).toMatchObject({ code: "DESIGNER_ORDER_HTTP_KEY" });
    const query = await post(`${url}?reason=changed`);
    expect(query.status).toBe(400); expect(await query.json()).toMatchObject({ code: "DESIGNER_ORDER_HTTP_QUERY" });
    expect(api.invalidate).not.toHaveBeenCalled();
  });
});
it("rejects duplicate Idempotency-Key headers before any write", async () => {
  const api = service(async () => null);
  await harness({ authenticate: async () => principal, service: api }, async url => {
    const response = await new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
      const client = request(url, { method: "POST", headers: ["Host", new URL(url).host, "Content-Type", "application/json", "Content-Length", "2", "Idempotency-Key", key, "Idempotency-Key", key] }, res => {
        let body = ""; res.setEncoding("utf8"); res.on("data", (chunk: string) => { body += chunk; });
        res.on("end", () => resolve({ status: res.statusCode, body }));
      });
      client.on("error", reject); client.end("{}");
    });
    expect(response.status).toBe(400); expect(JSON.parse(response.body)).toMatchObject({ code: "DESIGNER_ORDER_HTTP_KEY" });
    expect(api.invalidate).not.toHaveBeenCalled();
  });
});
it("requires JSON and bounds input before invoking the service", async () => {
  const api = service(async () => null);
  await harness({ authenticate: async () => principal, service: api }, async url => {
    const nonJson = await fetch(url, { method: "POST", headers: { "Idempotency-Key": key }, body: "{}" });
    expect(nonJson.status).toBe(415);
    const malformed = await post(url, "{"); expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ code: "DESIGNER_ORDER_HTTP_JSON" });
    const large = await post(url, JSON.stringify({ value: "x".repeat(65536) })); expect(large.status).toBe(413);
    expect(api.invalidate).not.toHaveBeenCalled();
  });
});
it("requires authentication before reaching the new write endpoint", async () => {
  const api = service(async () => null);
  await harness({ authenticate: async () => { throw failure("secret-auth-reason", 401); }, service: api }, async url => {
    const response = await post(url); expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "DESIGNER_ORDER_AUTH_REQUIRED", retryable: false });
    expect(api.invalidate).not.toHaveBeenCalled();
  });
});
it("fails closed against a service without invalidation support", async () => {
  const api = service(async () => null);
  const legacy = { prepare: api.prepare, commit: api.commit, inspect: api.inspect, recent: api.recent };
  await harness({ authenticate: async () => principal, service: legacy }, async url => {
    const response = await post(url); expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "DESIGNER_ORDER_HTTP_DISABLED", retryable: false });
    expect(legacy.prepare).not.toHaveBeenCalled(); expect(legacy.commit).not.toHaveBeenCalled();
  });
});
it.each([
  ["AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED", 503, 503, "AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED"],
  ["AI_DESIGNER_ORDER_INTENT_NOT_FOUND", 409, 409, "AI_DESIGNER_ORDER_INTENT_NOT_FOUND"],
  ["AI_DESIGNER_ORDER_OWNER_UNAVAILABLE", 403, 403, "AI_DESIGNER_ORDER_OWNER_UNAVAILABLE"],
  ["private-provider-error", 503, 500, "DESIGNER_ORDER_INTERNAL_ERROR"],
  ["AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED", 500, 500, "DESIGNER_ORDER_INTERNAL_ERROR"],
] as const)("maps %s/%s without exposing private failure data", async (code, statusCode, expectedStatus, expectedCode) => {
  await harness({ authenticate: async () => principal, service: service(async () => { throw failure(code, statusCode); }) }, async url => {
    const response = await post(url); expect(response.status).toBe(expectedStatus);
    const body: unknown = await response.json(); expect(body).toMatchObject({ code: expectedCode, retryable: false });
    expect(JSON.stringify(body)).not.toContain("private provider");
  });
});
it("aborts a timed-out invalidation and never sends a late terminal receipt", async () => {
  let observed: AbortSignal | undefined;
  const api = service(async (_actor, _key, signal) => {
    observed = signal;
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return { idempotencyKey: key, state: "invalidated", order: null, expiresAt: "2026-10-04T00:30:00.000Z" };
  });
  await harness({ authenticate: async () => principal, service: api, timeoutMs: 50 }, async url => {
    const response = await post(url); expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({ code: "DESIGNER_ORDER_HTTP_TIMEOUT", retryable: false });
    expect(api.invalidate).toHaveBeenCalledOnce(); expect(observed?.aborted).toBe(true);
    expect(api.prepare).not.toHaveBeenCalled(); expect(api.commit).not.toHaveBeenCalled();
  });
});
