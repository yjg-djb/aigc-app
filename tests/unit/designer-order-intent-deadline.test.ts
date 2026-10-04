// @vitest-environment node
import { createServer, request } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { createDesignerOrderIntentRoutes } from "../../server/api/routes/designer-order-intent-routes.ts";

const key = "b1700000-0000-4000-8000-000000000001";
const principal = { accountId: "b1700000-0000-4000-8000-000000000002", accountDomain: "consumer" as const };
type Options = Parameters<typeof createDesignerOrderIntentRoutes<typeof principal>>[0];
async function harness(options: Options, run: (url: string) => Promise<void>) {
  const route = createDesignerOrderIntentRoutes(options);
  const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://localhost") }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw Error("Missing local test address");
  try { await run(`http://127.0.0.1:${address.port}/api/ai/designer/order-intents/${key}/commit`); }
  finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}
function service(commit: NonNullable<Options["service"]>["commit"]): NonNullable<Options["service"]> {
  return { commit, prepare: async () => { throw Error("Unexpected prepare"); }, inspect: async () => { throw Error("Unexpected inspect"); }, recent: async () => { throw Error("Unexpected recent"); } };
}
const post = (url: string) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: "{}" });

it("aborts an unresolved commit at its deadline and returns an unknown outcome for read recovery", async () => {
  let observed: AbortSignal | undefined;
  const commit = vi.fn<NonNullable<Options["service"]>["commit"]>(async (_actor, _key, signal) => {
    observed = signal;
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return { status: "completed" };
  });
  await harness({ authenticate: async () => principal, service: service(commit), timeoutMs: 50 }, async url => {
    const response = await post(url);
    expect(response.status).toBe(504); expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ code: "DESIGNER_ORDER_HTTP_TIMEOUT", retryable: false });
    expect(commit).toHaveBeenCalledOnce(); expect(observed?.aborted).toBe(true);
  });
});
it("clears the deadline after a completed response", async () => {
  let observed: AbortSignal | undefined;
  await harness({ authenticate: async () => principal, timeoutMs: 50, service: service(async (_actor, _key, signal) => { observed = signal; return { status: "completed" }; }) }, async url => {
    const response = await post(url); expect(response.status).toBe(200); expect(await response.json()).toEqual({ intent: { status: "completed" } });
    await pause(90); expect(observed?.aborted).toBe(false);
  });
});
it("propagates a client disconnect to the running commit", async () => {
  let began!: () => void, stopped!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; }), aborted = new Promise<void>(resolve => { stopped = resolve; });
  let observed: AbortSignal | undefined;
  await harness({ authenticate: async () => principal, timeoutMs: 1000, service: service(async (_actor, _key, signal) => { observed = signal; signal.addEventListener("abort", stopped, { once: true }); began(); await aborted; return null; }) }, async url => {
    const client = request(url, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key } });
    const closed = new Promise<void>((resolve, reject) => { client.once("error", error => "code" in error && error.code === "ECONNRESET" ? resolve() : reject(error)); });
    client.end("{}"); await started; client.destroy(); await Promise.all([closed, aborted]); expect(observed?.aborted).toBe(true);
  });
});
