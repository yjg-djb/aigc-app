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
let focused = true, activeBinding = binding;
function requireValue<T>(value: T | undefined): T { if (value === undefined) throw Error("Missing synthetic fixture"); return value; }
function task(n: number, state: AgentTask["state"] = "completed"): AgentTask {
  const completed = state === "completed", terminal = ["completed", "unavailable", "cancelled", "failed"].includes(state);
  return { id: id(n), agent: "creative", projectId: id(900), state, reason: null, submissionState: null,
    dispatchExpiresAt: null, canCancel: !terminal, taskVersion: terminal ? 3 : null, updatedAt: "2026-10-04T08:00:00.000Z",
    billing: { priceVersion: "creative-v1", credits: 1, undeliveredPolicy: "release_undelivered_v1", state: state === "cancelled" || state === "failed" ? "released" : terminal ? "charged" : "reserved" },
    assets: completed ? [{ id: id(n), kind: "design", contentPath: `/api/ai/private-results/${id(n)}/content`, expiresAt: "9999-12-31T23:59:59.999Z" }] : [],
    design: completed ? { taskId: id(901), taskVersion: 3, identitySha256: "a".repeat(64) } : null };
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
function mount() { return renderHook(({ sessionBinding }) => useConfirmedWorks(sessionBinding), { wrapper, initialProps: { sessionBinding: activeBinding } }); }
const flush = async () => { await act(async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); }); };
function historyCalls() { return fetcher.mock.calls.filter(([input]) => urlOf(input).pathname === "/api/ai/agent-tasks/history"); }
function ids(hook: ReturnType<typeof mount>) { return hook.result.current.page?.items.map(item => item.id); }
async function more(hook: ReturnType<typeof mount>) { await act(() => hook.result.current.more()); await flush(); }
beforeEach(() => {
  vi.useFakeTimers(); focused = true; activeBinding = binding; AppState.currentState = "active"; records.clear(); confirmations.clear();
  fetcher.mockReset().mockImplementation(server);
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12_000 },
    metadata: { platform: "ios", version: "synthetic" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding: activeBinding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(async () => {
  cleanup(); await flush(); expect(nativeEvents.activity.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
  expect(fetcher.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true); vi.useRealTimers();
});

function populate(count: number) { for (let n = 10; n < 10 + count; n++) save(task(n)); }

it("an earlier load-more callback cannot replace later loaded works with its old page", async () => {
  populate(151); const hook = mount(); await flush(); const obsolete = hook.result.current.more;
  await more(hook); await more(hook); expect(ids(hook)).toHaveLength(150);
  const page = hook.result.current.page, count = historyCalls().length;
  await act(() => obsolete()); await flush();
  expect(hook.result.current.page).toBe(page); expect(ids(hook)).toHaveLength(150);
  expect(historyCalls()).toHaveLength(count); expect(hook.result.current.error).toBe(false);
});

it("a previous refresh's pagination cannot put the new list into an error state", async () => {
  populate(51); const hook = mount(); await flush(); const obsolete = hook.result.current.more;
  act(() => hook.result.current.retry()); await flush(); const page = hook.result.current.page;
  await act(() => obsolete()); await flush();
  expect(hook.result.current.error).toBe(false); expect(hook.result.current.page).toBe(page);
  expect(historyCalls()).toHaveLength(2); expect(hook.result.current.busy).toBe(false);
});

it("an old refresh callback cannot clear pages loaded since that callback was created", async () => {
  populate(51); const hook = mount(); await flush(); const obsolete = hook.result.current.retry;
  await more(hook); const page = hook.result.current.page; expect(ids(hook)).toHaveLength(51);
  act(() => obsolete()); await flush();
  expect(hook.result.current.page).toBe(page); expect(historyCalls()).toHaveLength(2);
});

it("ignores refresh callbacks from a visit before leaving and returning", async () => {
  populate(51); const hook = mount(); await flush(); const obsolete = hook.result.current.retry;
  focused = false; hook.rerender({ sessionBinding: activeBinding }); await flush();
  focused = true; hook.rerender({ sessionBinding: activeBinding }); await flush();
  const page = hook.result.current.page; act(() => obsolete()); await flush();
  expect(hook.result.current.page).toBe(page); expect(historyCalls()).toHaveLength(2);
});

it("old account pagination and refresh cannot interfere with the new account list", async () => {
  populate(51); const hook = mount(); await flush(); const obsolete = hook.result.current;
  activeBinding = "synthetic-confirmed-works-account-B";
  hook.rerender({ sessionBinding: activeBinding }); await flush(); const page = hook.result.current.page;
  await act(() => obsolete.more()); await flush();
  expect(hook.result.current.error).toBe(false); expect(hook.result.current.page).toBe(page);
  act(() => obsolete.retry()); await flush();
  expect(hook.result.current.page).toBe(page); expect(historyCalls()).toHaveLength(2);
});

it("the current failed page can still retry the same cursor", async () => {
  populate(51); const hook = mount(); await flush(); const retryPage = hook.result.current.more;
  fetcher.mockImplementation(async (input, options) => urlOf(input).searchParams.has("after")
    ? json({ code: "AI_AGENT_APP_UNAVAILABLE" }, 503) : server(input, options));
  await act(() => retryPage()); await flush(); expect(hook.result.current.error).toBe(true);
  fetcher.mockImplementation(server); await act(() => retryPage()); await flush();
  expect(ids(hook)).toHaveLength(51); expect(hook.result.current.error).toBe(false);
  expect(historyCalls().slice(1).map(([input]) => urlOf(input).searchParams.get("after"))).toEqual([id(59), id(59)]);
});

it("coalesces rapid current-page clicks and retains the current explicit refresh", async () => {
  populate(51); const hook = mount(); await flush();
  let finish: (() => void) | undefined;
  fetcher.mockImplementation(async (input, options) => {
    if (urlOf(input).searchParams.has("after")) await new Promise<void>(resolve => { finish = resolve; });
    return server(input, options);
  });
  const load = hook.result.current.more; let pending: Promise<void> | undefined;
  act(() => { pending = load(); }); await flush();
  await act(() => load()); await flush(); expect(historyCalls()).toHaveLength(2);
  await act(async () => { requireValue(finish)(); await pending; }); await flush();
  expect(ids(hook)).toHaveLength(51); fetcher.mockImplementation(server);
  act(() => hook.result.current.retry()); await flush(); expect(ids(hook)).toHaveLength(50);
  expect(historyCalls()).toHaveLength(3); expect(hook.result.current.error).toBe(false);
});

it("old callbacks after unmount do not send another request", async () => {
  populate(51); const hook = mount(); await flush(); const obsolete = hook.result.current;
  hook.unmount(); await act(() => obsolete.more()); act(() => obsolete.retry()); await flush();
  expect(historyCalls()).toHaveLength(1);
});
