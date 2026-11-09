import { afterEach, expect, it, vi } from "vitest";
import { createMobileApiClient, rateLimitWaitMs } from "../src/platform/network/apiClient.ts";
import { agentReadCacheable, cachedAgentRead, clearAgentReads, rememberAgentRead } from "../src/shared/ai/agentReadCache.ts";

// Studio "crash" 2026-11-09: server 429 refusals after repeated studio returns. Covers the 30 s read cache and the
// single rate-limit retry for safe reads.
afterEach(() => { vi.restoreAllMocks(); clearAgentReads(); });

function client(statuses: number[]) {
  const fetcher = vi.fn<typeof fetch>(async () => {
    const status = statuses.shift() ?? 200;
    return new Response(JSON.stringify(status === 200 ? { ok: true } : { code: "RATE_LIMITED", message: "too many" }),
      { status, headers: { "Content-Type": "application/json", ...(status === 429 ? { "Retry-After": "0" } : {}) } });
  });
  const api = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 5000 },
    metadata: { platform: "ios", version: "synthetic-rate-limit" }, fetchImplementation: fetcher,
    sessionProvider: { readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding: "synthetic-binding" }), recoverAccessSession: async () => null } });
  return { api, fetcher };
}

it("reads the Retry-After wait within 0.25-10 s, 2 s when missing or unreadable", () => {
  expect(rateLimitWaitMs(null)).toBe(2000);
  expect(rateLimitWaitMs("abc")).toBe(2000);
  expect(rateLimitWaitMs("-1")).toBe(2000);
  expect(rateLimitWaitMs("0")).toBe(250);
  expect(rateLimitWaitMs("1")).toBe(1000);
  expect(rateLimitWaitMs("3600")).toBe(10000);
});

it("retries a refused read once after the server's wait", async () => {
  const { api, fetcher } = client([429, 200]);
  await expect(api.request("/api/synthetic", { method: "GET" })).resolves.toEqual({ ok: true });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("does not retry a read twice", async () => {
  const { api, fetcher } = client([429, 429, 200]);
  await expect(api.request("/api/synthetic", { method: "GET" })).rejects.toBeDefined();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("never repeats a refused write", async () => {
  const { api, fetcher } = client([429, 200]);
  await expect(api.request("/api/synthetic", { method: "POST", body: {}, idempotencyKey: "synthetic-key-0001" })).rejects.toBeDefined();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("caches only answers that do not change while the app is open", () => {
  for (const path of ["/api/ai/agent-tasks/session", "/api/ai/agent-tasks/policies", "/api/ai/display-vehicles", "/api/ai/vehicle-product/capability", "/api/ai/wearable/capability", "/api/ai/system-models?limit=20"])
    expect(agentReadCacheable(path), path).toBe(true);
  for (const path of ["/api/ai/agent-tasks/0e7a64c6-3a0b-4a4b-9d0f-1a2b3c4d5e6f/confirmation", "/api/ai/agent-tasks", "/api/ai/agent-tasks/history",
    "/api/ai/try-on/sources?source=work", "/api/ai/wearable/sources?source=work", "/api/ai/try-on/display-profile/work/x"])
    expect(agentReadCacheable(path), path).toBe(false);
});

it("reuses an answer for 30 s, then reads again; any write clears it", () => {
  let now = 1_000_000; vi.spyOn(Date, "now").mockImplementation(() => now);
  rememberAgentRead("account-A:/api/ai/agent-tasks/policies", { terms: 1 });
  expect(cachedAgentRead("account-A:/api/ai/agent-tasks/policies")).toEqual({ data: { terms: 1 } });
  expect(cachedAgentRead("account-B:/api/ai/agent-tasks/policies")).toBeNull();
  now += 30_001;
  expect(cachedAgentRead("account-A:/api/ai/agent-tasks/policies")).toBeNull();
  rememberAgentRead("account-A:/api/ai/agent-tasks/policies", { terms: 2 });
  clearAgentReads();
  expect(cachedAgentRead("account-A:/api/ai/agent-tasks/policies")).toBeNull();
});
