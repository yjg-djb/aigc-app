import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import type { AgentTask } from "../src/shared/ai/agentClient/types";
import { AppState, nativeEvents } from "./native-test-boundary";

const boundary = vi.hoisted((): { client: MobileApiClient | null } => ({ client: null }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) {
    if (!boundary.client) throw Error("Missing synthetic client");
    return boundary.client.request<T>(path, options);
  },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) {
    if (!boundary.client) throw Error("Missing synthetic client");
    return boundary.client.requestWithMetadata<T>(path, options);
  },
} }));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { useConfirmedWorks } from "../src/features/profile/useConfirmedWorks";

// The hook, focus gate, history decoder and API client are real. Only the HTTP
// boundary is synthetic. In the real repository a saved but revoked result stays
// in confirmed history as unavailable, with empty assets and a null design.
const id = (n: number) => `97000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const binding = "synthetic-confirmed-works-account";
const fetcher = vi.fn<typeof fetch>();
const records = new Map<string, AgentTask>(), confirmations = new Set<string>();
let focused = true;
function requireValue<T>(value: T | undefined): T { if (value === undefined) throw Error("Missing synthetic fixture"); return value; }
function task(n: number, state: AgentTask["state"] = "completed"): AgentTask {
  const completed = state === "completed", terminal = ["completed", "unavailable", "cancelled", "failed"].includes(state);
  return { id: id(n), agent: "creative", projectId: id(900), state, reason: null, submissionState: null,
    dispatchExpiresAt: null, canCancel: !terminal, taskVersion: terminal ? 3 : null, updatedAt: "2026-10-04T08:00:00.000Z",
    billing: { priceVersion: "creative-v1", credits: 1, undeliveredPolicy: "release_undelivered_v1", state: state === "cancelled" || state === "failed" ? "released" : terminal ? "charged" : "reserved" },
    assets: completed ? [{ id: id(n), kind: "design", contentPath: `/api/ai/private-results/${id(n)}/content`, expiresAt: "9999-12-31T23:59:59.999Z" }] : [],
    design: completed ? { taskId: id(901), taskVersion: 3, identitySha256: "a".repeat(64) } : null };
}
function display(n: number): AgentTask {
  const item = task(n);
  return { ...item, agent: "display", design: null,
    assets: [{ id: id(n + 10_000), kind: "model_display", contentPath: `/api/ai/display-results/${id(n)}/assets/${id(n + 10_000)}/content`, expiresAt: "9999-12-31T23:59:59.999Z" }] };
}
function save(item: AgentTask) { records.set(item.id, item); confirmations.add(item.id); return item; }
function json(value: unknown, status = 200) { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } }); }
function urlOf(input: string | URL | Request) { return new URL(input instanceof Request ? input.url : input.toString()); }
async function server(input: string | URL | Request, options?: RequestInit): Promise<Response> {
  const url = urlOf(input);
  if (options?.method !== "GET") throw Error("This list must never write");
  if (url.pathname === "/api/ai/agent-tasks/session") return json({ accountId: id(1) });
  if (url.pathname !== "/api/ai/agent-tasks/history") throw Error("Unexpected synthetic request");
  // Mirror only history membership and raw page cursors, never availability:
  // confirmed creative entries remain in this history after revocation.
  const all = [...records.values()].filter(item => url.searchParams.get("creative") !== "confirmed" || item.agent !== "creative" || confirmations.has(item.id));
  const after = url.searchParams.get("after"), start = after ? all.findIndex(item => item.id === after) + 1 : 0;
  if (after && start === 0) return json({ code: "AI_AGENT_HISTORY_CURSOR_UNAVAILABLE" }, 404);
  const items = all.slice(start, start + 50);
  return json({ items, nextAfter: all.length > start + 50 ? requireValue(items.at(-1)).id : null });
}
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function mount() { return renderHook(() => useConfirmedWorks(binding), { wrapper }); }
const flush = async () => { await act(async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); }); };
function historyCalls() { return fetcher.mock.calls.filter(([input]) => urlOf(input).pathname === "/api/ai/agent-tasks/history"); }
function ids(hook: ReturnType<typeof mount>) { return hook.result.current.page?.items.map(item => item.id); }
async function more(hook: ReturnType<typeof mount>) { await act(() => hook.result.current.more()); await flush(); }
beforeEach(() => {
  vi.useFakeTimers(); focused = true; AppState.currentState = "active"; records.clear(); confirmations.clear();
  fetcher.mockReset().mockImplementation(server);
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12_000 },
    metadata: { platform: "ios", version: "synthetic" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding: binding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(async () => {
  cleanup(); await flush(); expect(nativeEvents.activity.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
  expect(fetcher.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true); vi.useRealTimers();
});

it("does not present a saved unavailable record as an openable work", async () => {
  const revoked = save(task(10, "unavailable")), available = save(task(11));
  const hook = mount(); await flush();
  expect(hook.result.current.error).toBe(false);
  expect(ids(hook)).toEqual([available.id]);
  expect(records.get(revoked.id)).toEqual(revoked);
  expect(confirmations.has(revoked.id)).toBe(true);
});

it("filters unavailable records from later pages while preserving confirmed available works in order", async () => {
  for (let n = 10; n < 60; n++) save(task(n));
  save(task(60, "unavailable")); save(task(61)); records.set(id(62), display(62)); save(task(63));
  const hook = mount(); await flush(); await more(hook);
  expect(ids(hook)).toEqual([...Array.from({ length: 50 }, (_, n) => id(n + 10)), id(61), id(63)]);
  expect(hook.result.current.page?.nextAfter).toBeNull();
  expect(hook.result.current.error).toBe(false);
});

it("keeps the server cursor across consecutive pages whose records are all filtered", async () => {
  for (let n = 10; n < 110; n++) save(task(n, "unavailable"));
  save(task(110));
  const hook = mount(); await flush();
  expect(ids(hook)).toEqual([]); expect(hook.result.current.page?.nextAfter).toBe(id(59));
  await more(hook);
  expect(ids(hook)).toEqual([]); expect(hook.result.current.page?.nextAfter).toBe(id(109));
  await more(hook);
  expect(ids(hook)).toEqual([id(110)]); expect(hook.result.current.page?.nextAfter).toBeNull();
  expect(historyCalls().map(([input]) => urlOf(input).searchParams.get("after"))).toEqual([null, id(59), id(109)]);
});

it("keeps a fully filtered terminal page empty without treating it as a request failure", async () => {
  save(task(10, "unavailable")); records.set(id(11), display(11));
  const hook = mount(); await flush();
  expect(ids(hook)).toEqual([]); expect(hook.result.current.page?.nextAfter).toBeNull();
  expect(hook.result.current.error).toBe(false); expect(hook.result.current.busy).toBe(false);
  await more(hook); expect(historyCalls()).toHaveLength(1);
});

it("keeps only confirmed creations and retains the server's permanent saved-work expiry", async () => {
  const saved = save(task(10)); records.set(id(11), task(11)); records.set(id(12), display(12));
  const hook = mount(); await flush();
  expect(ids(hook)).toEqual([saved.id]);
  expect(hook.result.current.page?.items[0]).toEqual(saved);
  expect(historyCalls().map(([input]) => urlOf(input).searchParams.get("creative"))).toEqual(["confirmed"]);
});

it("does not show other non-completed creative states as saved work cards", async () => {
  for (const [index, state] of (["queued", "processing", "delivering", "needs_review", "cancelled", "failed"] as const).entries()) save(task(index + 10, state));
  save(task(20)); const hook = mount(); await flush();
  expect(ids(hook)).toEqual([id(20)]); expect(hook.result.current.error).toBe(false);
});

it("rejects an available work repeated across pages instead of duplicating or discarding prior works", async () => {
  for (let n = 10; n < 61; n++) save(task(n));
  const hook = mount(); await flush(); const before = hook.result.current.page;
  fetcher.mockImplementation(async (input, options) => urlOf(input).searchParams.has("after")
    ? json({ items: [task(10), task(61)], nextAfter: null }) : server(input, options));
  await more(hook);
  expect(hook.result.current.error).toBe(true); expect(hook.result.current.page).toBe(before);
  expect(ids(hook)).toHaveLength(50); expect(new Set(ids(hook)).size).toBe(50);
});

it("retains the usable first page and its cursor on a page failure, then allows the same page to retry", async () => {
  for (let n = 10; n < 61; n++) save(task(n));
  const hook = mount(); await flush(); const before = hook.result.current.page;
  fetcher.mockImplementation(async (input, options) => urlOf(input).searchParams.has("after")
    ? json({ code: "AI_AGENT_APP_UNAVAILABLE" }, 503) : server(input, options));
  await more(hook); expect(hook.result.current.error).toBe(true); expect(hook.result.current.page).toBe(before);
  fetcher.mockImplementation(server); await more(hook);
  expect(hook.result.current.error).toBe(false); expect(ids(hook)).toHaveLength(51);
  expect(historyCalls().slice(1).every(([input]) => urlOf(input).searchParams.get("after") === id(59))).toBe(true);
});

it("removes a now-unavailable confirmed work after returning from its detail without deleting history", async () => {
  save(task(10)); save(task(11)); const hook = mount(); await flush(); expect(ids(hook)).toEqual([id(10), id(11)]);
  focused = false; hook.rerender(); await flush(); expect(hook.result.current.page).toBeNull();
  records.set(id(10), task(10, "unavailable"));
  focused = true; hook.rerender(); await flush();
  expect(ids(hook)).toEqual([id(11)]); expect(confirmations.has(id(10))).toBe(true);
  expect(historyCalls()).toHaveLength(2);
});

it.each(["assets", "design"] as const)("rejects an invalid completed record with missing %s at the typed boundary", async field => {
  const invalid = { ...task(10), [field]: field === "assets" ? [] : null };
  fetcher.mockImplementation(async (input, options) => urlOf(input).pathname.endsWith("/history")
    ? json({ items: [invalid], nextAfter: null }) : server(input, options));
  const hook = mount(); await flush();
  expect(hook.result.current.page).toBeNull(); expect(hook.result.current.error).toBe(true);
});
