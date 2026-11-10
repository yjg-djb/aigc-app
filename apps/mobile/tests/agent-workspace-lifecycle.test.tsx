import { StrictMode, Suspense, startTransition, useLayoutEffect, useState, type ReactNode } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { prepareCreative, restoreCreateCommand, type AgentDraft, type AgentTask } from "../src/shared/ai/agentClient";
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
import { useAgentWorkspace } from "../src/features/agents/useAgentWorkspace";
import { clearAgentReads } from "../src/shared/ai/agentReadCache";
import { agentWorkspaceCopy } from "../src/shared/messages/agentWorkspace.ts";

// The workspace, screen gate, agent protocol decoder and mobile API client are real.
// Only the network/native event boundaries use synthetic local data.
type Workspace = ReturnType<typeof useAgentWorkspace>;
type Props = { binding: string; projectId?: string; taskId?: string; taskRevision?: number; canvas?: boolean };
const id = (n: number) => `98000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bindingA = "synthetic-workspace-A", bindingB = "synthetic-workspace-B";
const terms = { creative: { priceVersion: "creative-v1", credits: 1, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const },
  display: { priceVersion: "display-v1", credits: 2, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const } };
const tasks = new Map<string, AgentTask>(), drafts = new Map<string, AgentDraft>();
const fetcher = vi.fn<typeof fetch>();
let focused = true, sessionBinding = bindingA;
let loseSave = false, loseSubmit = false, rejectSubmit = false;
const taskA = id(10), taskB = id(11), projectA = id(20), projectB = id(21);
const initialProps: Props = { binding: bindingA, projectId: projectA, taskId: taskA, canvas: true };
const flush = async () => { await act(async () => { for (let i = 0; i < 160; i++) await Promise.resolve(); }); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function requireValue<T>(value: T | undefined): T { if (value === undefined) throw Error("Missing synthetic fixture"); return value; }
function makeTask(key: string, projectId = projectA, completed = true): AgentTask {
  return { id: key, projectId, agent: "creative", state: completed ? "completed" : "queued", canCancel: !completed,
    reason: null, submissionState: null, taskVersion: completed ? 3 : null, updatedAt: new Date().toISOString(),
    dispatchExpiresAt: new Date(Date.now() + 300_000).toISOString(),
    assets: completed ? [{ id: key, kind: "design", contentPath: `/api/ai/private-results/${key}/content`, expiresAt: new Date(Date.now() + 300_000).toISOString() }] : [],
    design: completed ? { taskId: id(80), taskVersion: 3, identitySha256: "a".repeat(64) } : null,
    billing: { priceVersion: "creative-v1", credits: 1, undeliveredPolicy: "release_undelivered_v1", state: completed ? "charged" : "reserved" } };
}
function makeDraft(key = id(40)): AgentDraft {
  return { command: prepareCreative(id(1), key, terms.creative, { projectId: projectA, requestText: "synthetic design" }),
    createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 604_800_000).toISOString() };
}
function json(data: unknown, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }); }
async function server(input: string | URL | Request, options?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString()), path = url.pathname;
  if (path.endsWith("/session")) return json({ accountId: sessionBinding === bindingA ? id(1) : id(2) });
  if (path.endsWith("/policies")) return json(terms);
  if (path.endsWith("/system-models")) return json({ models: [], nextAfter: null });
  if (path.endsWith("/history")) return json({ items: [...tasks.values()], nextAfter: null });
  if (path.endsWith("/drafts") && options?.method === "GET") return json({ items: [...drafts.values()].filter(draft => !tasks.has(draft.command.body.idempotencyKey)), nextAfter: null });
  if (path.endsWith("/drafts") && options?.method === "POST") {
    if (typeof options.body !== "string") throw Error("Missing command body");
    const command = restoreCreateCommand(JSON.parse(options.body));
    const draft = { command, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 604_800_000).toISOString() };
    drafts.set(command.body.idempotencyKey, draft);
    if (loseSave) { loseSave = false; throw Error("Synthetic lost save receipt"); }
    return json(draft);
  }
  if (path.endsWith("/submit")) {
    if (rejectSubmit) return json({ code: "AI_OPERATIONS_PAUSED" }, 503);
    const key = requireValue(path.split("/").at(-2)), draft = requireValue(drafts.get(key));
    const prior = tasks.get(key), item = prior ?? makeTask(key, draft.command.body.input.projectId, false);
    tasks.set(key, item);
    if (loseSubmit) { loseSubmit = false; throw Error("Synthetic lost submit receipt"); }
    return json({ item, replayed: !!prior }, 202);
  }
  if (path.endsWith("/confirm")) return json({ confirmationId: id(60), replayed: false });
  if (path.endsWith("/confirmation")) return json({ item: requireValue(tasks.get(requireValue(path.split("/").at(-2)))), confirmationId: id(60) });
  if (path.endsWith("/cancel")) {
    const key = requireValue(path.split("/").at(-2)), task = requireValue(tasks.get(key));
    const item: AgentTask = { ...task, state: "cancelled", canCancel: false, billing: { ...task.billing, state: "released" } };
    tasks.set(key, item);
    return json({ item, replayed: false, resolution: { generationId: key, reason: "user_cancelled", resolvedAt: new Date().toISOString(), releasedCredits: task.billing.credits } });
  }
  const task = tasks.get(requireValue(path.split("/").at(-1)));
  return task ? json(task) : json({ code: "AI_AGENT_APP_TASK_NOT_FOUND" }, 404);
}
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function useWorkspace(props: Props) { return useAgentWorkspace(props.binding, "creative", undefined, {
  canvas: props.canvas !== false, projectScoped: !!props.projectId, projectId: props.projectId, taskId: props.taskId, taskRevision: props.taskRevision,
}); }
function mount(props = initialProps) { return renderHook(useWorkspace, { initialProps: props, wrapper }); }
function calls(suffix?: string, method?: string) {
  return fetcher.mock.calls.filter(([input, options]) => (!suffix || String(input).includes(suffix)) && (!method || options?.method === method));
}
function writes() { return calls(undefined, "POST"); }
function foreground(active: boolean) { act(() => { AppState.currentState = active ? "active" : "background"; for (const callback of nativeEvents.activity) callback(AppState.currentState); }); }
beforeEach(() => {
  vi.useFakeTimers(); focused = true; AppState.currentState = "active"; sessionBinding = bindingA;
  loseSave = false; loseSubmit = false; rejectSubmit = false; tasks.clear(); drafts.clear();
  tasks.set(taskA, makeTask(taskA)); tasks.set(taskB, makeTask(taskB, projectB));
  fetcher.mockReset().mockImplementation(server);
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12_000 },
    metadata: { platform: "ios", version: "synthetic" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(async () => { cleanup(); await flush(); expect(nativeEvents.activity.size).toBe(0); expect(vi.getTimerCount()).toBe(0); vi.useRealTimers(); });

it.each([
  ["AI_TRY_ON_SOURCE_CHECK_TIMEOUT", agentWorkspaceCopy.error.displayCheckTimeout],
  ["AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", agentWorkspaceCopy.error.displayCheckUnavailable],
] as const)("releases a first pre-admission %s response and lets the user change the display selection", async (code, message) => {
  tasks.clear();
  fetcher.mockImplementation((input, options) => String(input).endsWith("/submit") ? Promise.resolve(json({ code }, 503)) : server(input, options));
  const hook = renderHook(() => useAgentWorkspace(bindingA, "display", undefined, { canvas: true }), { wrapper }); await flush();
  await act(() => hook.result.current.generateTryOn([{ source: "favorite", id: id(70), slot: "top" }], id(80), "自然光")); await flush();
  expect(hook.result.current).toMatchObject({ busy: false, submissionUnconfirmed: false, draft: null, task: null, error: message });
  act(() => hook.result.current.refresh()); await flush();
  expect(hook.result.current.submissionUnconfirmed).toBe(false);
  expect(calls("/submit", "POST")).toHaveLength(1);
  await act(() => hook.result.current.generateTryOn([{ source: "favorite", id: id(71), slot: "bottom" }], id(80), "室外")); await flush();
  expect(calls("/submit", "POST")).toHaveLength(2);
  const saves = calls("/drafts", "POST").filter(([input]) => !String(input).includes("/submit"));
  expect(saves[1]?.[1]?.body).not.toBe(saves[0]?.[1]?.body);
});

it.each([
  ["AI_DISPLAY_DESIGN_UNAVAILABLE", 404, agentWorkspaceCopy.error.displayWorkUnavailable],
  ["AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE", 404, agentWorkspaceCopy.error.sourceUnavailable],
  ["AI_TRY_ON_SOURCE_CHANGED", 409, agentWorkspaceCopy.error.displaySourceChanged],
  ["AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", 503, agentWorkspaceCopy.error.displayCheckUnavailable],
] as const)("lets a confirmed-work display replace its selection after first %s rejection", async (code, status, message) => {
  tasks.clear(); const source = makeTask(taskA);
  fetcher.mockImplementation((input, options) => String(input).endsWith("/confirmation")
    ? Promise.resolve(json({ item: source, confirmationId: id(60) }))
    : String(input).endsWith("/submit") ? Promise.resolve(json({ code }, status)) : server(input, options));
  const hook = renderHook(() => useAgentWorkspace(bindingA, "display", undefined, { canvas: true }), { wrapper }); await flush();
  await act(() => hook.result.current.generateDisplay(source, id(80), "自然光")); await flush();
  expect(hook.result.current).toMatchObject({ busy: false, submissionUnconfirmed: false, draft: null, task: null, error: message });
  act(() => hook.result.current.refresh()); await flush(); expect(calls("/submit", "POST")).toHaveLength(1);
  await act(() => hook.result.current.generateDisplay(source, null, "换成无模特的场景")); await flush();
  const saves = calls("/drafts", "POST").filter(([input]) => !String(input).includes("/submit"));
  expect(saves).toHaveLength(2); expect(saves[1]?.[1]?.body).not.toBe(saves[0]?.[1]?.body);
  expect(calls("/submit", "POST")).toHaveLength(2);
});

it.each([false, true])("keeps the original display command after earlier lost receipt, confirmed work=%s", async confirmedWork => {
  tasks.clear(); let attempts = 0;
  const source = makeTask(taskA);
  fetcher.mockImplementation(async (input, options) => {
    if (String(input).endsWith("/confirmation")) return json({ item: source, confirmationId: id(60) });
    if (String(input).endsWith("/submit")) {
      if (++attempts === 1) throw Error("lost submit receipt");
      return json({ code: "AI_TRY_ON_SOURCE_CHECK_TIMEOUT" }, 503);
    }
    return server(input, options);
  });
  const hook = renderHook(() => useAgentWorkspace(bindingA, "display", undefined, { canvas: true }), { wrapper }); await flush();
  await act(() => confirmedWork ? hook.result.current.generateDisplay(source, null, "自然光")
    : hook.result.current.generateTryOn([{ source: "favorite", id: id(70), slot: "top" }], id(80), "自然光")); await flush();
  const original = hook.result.current.draft?.command;
  expect(hook.result.current.submissionUnconfirmed).toBe(true);
  await act(() => hook.result.current.resumeGeneration()); await flush();
  expect(hook.result.current.submissionUnconfirmed).toBe(true);
  expect(hook.result.current.draft?.command).toEqual(original);
});

it("does not confirm a new project task through a retained valid old confirm", async () => {
  const hook = mount(); await flush(); expect(hook.result.current.task?.id).toBe(taskA); const old = hook.result.current;
  hook.rerender({ ...initialProps, projectId: projectB, taskId: taskB }); await flush(); expect(hook.result.current.task?.id).toBe(taskB);
  await act(() => old.confirm()); await flush(); expect(writes()).toHaveLength(0);
  await act(() => hook.result.current.confirm()); await flush(); expect(calls(`${taskB}/confirm`, "POST")).toHaveLength(1);
});

it("does not cancel a new task through an old taskRevision callback", async () => {
  tasks.set(taskA, makeTask(taskA, projectA, false)); tasks.set(taskB, makeTask(taskB, projectA, false));
  const hook = mount(); await flush(); const old = hook.result.current;
  hook.rerender({ ...initialProps, taskId: taskB, taskRevision: 2 }); await flush(); expect(hook.result.current.task?.id).toBe(taskB);
  await act(() => old.cancel()); await flush(); expect(writes()).toHaveLength(0);
  await act(() => hook.result.current.cancel()); await flush(); expect(calls(`${taskB}/cancel`, "POST")).toHaveLength(1);
});

it("keeps a valid old account callback inert after account A-B-A", async () => {
  const hook = mount(); await flush(); const old = hook.result.current;
  sessionBinding = bindingB; hook.rerender({ ...initialProps, binding: bindingB }); await flush();
  sessionBinding = bindingA; hook.rerender(initialProps); await flush();
  await act(() => old.generateCreative("old request", "")); await flush(); expect(writes()).toHaveLength(0);
  await act(() => hook.result.current.generateCreative("current request", "")); await flush(); expect(calls("/submit", "POST")).toHaveLength(1);
});

it.each(["newRequest", "openDraft", "refresh"] as const)("an old idle %s cannot change the later unknown command", async action => {
  tasks.clear(); const hook = mount({ binding: bindingA }); await flush(); const old = hook.result.current;
  loseSubmit = true; await act(() => hook.result.current.generateCreative("preserve exact intent", "")); await flush();
  expect(hook.result.current.submissionUnconfirmed).toBe(true); const snapshot = hook.result.current;
  const reads = fetcher.mock.calls.length;
  act(() => action === "openDraft" ? old.openDraft(makeDraft()) : old[action]()); await flush();
  expect(hook.result.current.submissionUnconfirmed).toBe(true); expect(hook.result.current.draft).toEqual(snapshot.draft);
  expect(fetcher.mock.calls).toHaveLength(reads);
  await act(() => hook.result.current.resumeGeneration()); await flush();
  const saves = calls("/drafts", "POST").filter(([input]) => !String(input).includes("/submit"));
  expect(saves).toHaveLength(2); expect(saves[1]?.[1]?.body).toBe(saves[0]?.[1]?.body);
  expect(hook.result.current.submissionUnconfirmed).toBe(false);
});

it("does not let old confirmation select another task opened within the same lease", async () => {
  const hook = mount({ binding: bindingA, canvas: false }); await flush();
  act(() => hook.result.current.openTask(requireValue(tasks.get(taskA)))); await flush(); const old = hook.result.current;
  act(() => hook.result.current.openTask(requireValue(tasks.get(taskB)))); await flush(); expect(hook.result.current.task?.id).toBe(taskB);
  await act(() => old.confirm()); await flush(); expect(writes()).toHaveLength(0);
});

it("does not let a suspended uncommitted project render refresh the committed project", async () => {
  const wait = deferred<void>(), setters: ((props: Props) => void)[] = [];
  const observe = vi.fn<(stage: "committed" | "suspended", value: Workspace) => void>();
  const latest = (stage: "committed" | "suspended") => requireValue(observe.mock.calls.filter(([kind]) => kind === stage).at(-1)?.[1]);
  function Consumer({ props }: { props: Props }) {
    const current = useWorkspace(props);
    if (props.projectId === projectB) { observe("suspended", current); throw wait.promise; }
    observe("committed", current); return null;
  }
  function Host() { const [props, set] = useState(initialProps); useLayoutEffect(() => { setters.push(set); }, [set]); return <Suspense fallback={null}><Consumer props={props} /></Suspense>; }
  render(<Host />); await flush(); expect(latest("committed").task?.id).toBe(taskA);
  act(() => startTransition(() => requireValue(setters.at(-1))({ ...initialProps, projectId: projectB, taskId: taskB })));
  const staged = latest("suspended"), count = fetcher.mock.calls.length;
  act(staged.refresh); await flush(); expect(fetcher.mock.calls).toHaveLength(count); expect(latest("committed").task?.id).toBe(taskA);
});

it.each(["focus", "foreground"] as const)("renews on %s return without allowing the valid old lease to mutate", async kind => {
  const hook = mount(); await flush(); const old = hook.result.current;
  if (kind === "focus") { focused = false; hook.rerender(initialProps); } else foreground(false);
  const hidden = hook.result.current;
  await act(() => old.generateCreative("hidden", "")); act(old.newRequest); await flush(); expect(writes()).toHaveLength(0);
  if (kind === "focus") { focused = true; hook.rerender(initialProps); } else foreground(true);
  await flush(); expect(hook.result.current.task?.id).toBe(taskA); expect(writes()).toHaveLength(0);
  const count = fetcher.mock.calls.length;
  await act(() => old.confirm()); await act(() => hidden.confirm()); act(old.refresh); await flush();
  expect(fetcher.mock.calls).toHaveLength(count);
  await act(() => hook.result.current.confirm()); await flush(); expect(calls("/confirm", "POST")).toHaveLength(1);
});

it("does not revive the first setup's callbacks after StrictMode replay", async () => {
  const views: Workspace[] = [];
  function Consumer() { const workspace = useWorkspace(initialProps); views.push(workspace); return null; }
  render(<StrictMode><Consumer /></StrictMode>); await flush();
  const first = requireValue(views[0]), current = requireValue(views.at(-1)); expect(current.task?.id).toBe(taskA);
  const count = fetcher.mock.calls.length; act(first.refresh); await act(() => first.confirm()); await flush();
  expect(fetcher.mock.calls).toHaveLength(count); await act(() => current.confirm()); await flush(); expect(writes()).toHaveLength(1);
});

it("keeps valid callbacks from an unmounted identical workspace inert", async () => {
  const first = mount(); await flush(); const old = first.result.current; first.unmount();
  const next = mount(); await flush(); const count = fetcher.mock.calls.length;
  await act(() => old.confirm()); act(() => { old.newRequest(); old.refresh(); }); await flush();
  expect(fetcher.mock.calls).toHaveLength(count); expect(next.result.current.task?.id).toBe(taskA);
});

it("committed polling survives a suspended same-project taskRevision without reading its task", async () => {
  tasks.set(taskA, makeTask(taskA, projectA, false)); tasks.set(taskB, makeTask(taskB, projectA, false));
  const wait = deferred<void>(), setters: ((changed: boolean) => void)[] = [];
  const observe = vi.fn<(stage: "committed" | "suspended", value: Workspace) => void>();
  const latest = (stage: "committed" | "suspended") => requireValue(observe.mock.calls.filter(([kind]) => kind === stage).at(-1)?.[1]);
  function Consumer({ changed }: { changed: boolean }) {
    const value = useWorkspace(changed ? { ...initialProps, taskId: taskB, taskRevision: 2 } : initialProps);
    if (changed) { observe("suspended", value); throw wait.promise; }
    observe("committed", value); return null;
  }
  function Host() { const [changed, setChanged] = useState(false); useLayoutEffect(() => { setters.push(setChanged); }, [setChanged]); return <Suspense fallback={null}><Consumer changed={changed} /></Suspense>; }
  render(<Host />); await flush(); act(() => startTransition(() => requireValue(setters.at(-1))(true)));
  const staged = latest("suspended"); expect(staged.client).toBeNull();
  await act(() => staged.cancel()); act(staged.refresh); await flush(); expect(writes()).toHaveLength(0);
  const reads = calls(taskA, "GET").length;
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(calls(taskA, "GET")).toHaveLength(reads + 1); expect(calls(taskB, "GET")).toHaveLength(0);
  expect(latest("committed").task?.id).toBe(taskA);
});

it("locks same-frame generation and local clear before React publishes busy state", async () => {
  tasks.clear(); const hook = mount({ binding: bindingA }); await flush(); const current = hook.result.current;
  act(() => { void current.generateCreative("only once", ""); void current.generateCreative("second", ""); current.newRequest(); current.openDraft(makeDraft()); });
  await flush(); expect(calls("/submit", "POST")).toHaveLength(1); expect(drafts.size).toBe(1); expect(hook.result.current.task?.state).toBe("queued");
});

it("preserves the exact lost-save command across focus recovery and explicit resume", async () => {
  tasks.clear(); const props = { binding: bindingA }; const hook = mount(props); await flush();
  loseSave = true; await act(() => hook.result.current.generateCreative("exact pending content", "coat")); await flush();
  expect(hook.result.current.submissionUnconfirmed).toBe(true); expect(calls("/submit", "POST")).toHaveLength(0);
  focused = false; hook.rerender(props); focused = true; hook.rerender(props); await flush();
  expect(writes()).toHaveLength(1); expect(hook.result.current.submissionUnconfirmed).toBe(true);
  await act(() => hook.result.current.resumeGeneration()); await flush();
  const saves = calls("/drafts", "POST").filter(([input]) => !String(input).includes("/submit"));
  expect(saves).toHaveLength(2); expect(saves[1]?.[1]?.body).toBe(saves[0]?.[1]?.body);
  expect(calls("/submit", "POST")).toHaveLength(1); expect(hook.result.current.submissionUnconfirmed).toBe(false);
});

it("focus recovery observes a lost submit receipt without automatically submitting again", async () => {
  tasks.clear(); const props = { binding: bindingA }; const hook = mount(props); await flush();
  loseSubmit = true; await act(() => hook.result.current.generateCreative("observe receipt", "")); await flush();
  expect(hook.result.current.submissionUnconfirmed).toBe(true); const count = writes().length;
  foreground(false); foreground(true); await flush();
  expect(writes()).toHaveLength(count); expect(hook.result.current.task?.state).toBe("queued"); expect(hook.result.current.submissionUnconfirmed).toBe(false);
});

it("a later definitive retry rejection does not discard an earlier unknown admission", async () => {
  tasks.clear(); const hook = mount({ binding: bindingA }); await flush();
  loseSubmit = true; await act(() => hook.result.current.generateCreative("unknown admission", "")); await flush();
  rejectSubmit = true; await act(() => hook.result.current.resumeGeneration()); await flush(); expect(hook.result.current.submissionUnconfirmed).toBe(true);
  rejectSubmit = false; await act(() => hook.result.current.resumeGeneration()); await flush();
  const saves = calls("/drafts", "POST").filter(([input]) => !String(input).includes("/submit")); expect(saves).toHaveLength(3);
  expect(new Set(saves.map(([, options]) => options?.body)).size).toBe(1); expect(tasks.size).toBe(1); expect(hook.result.current.task?.state).toBe("queued");
});

it("ignores a late confirmation receipt and callback after a project switch", async () => {
  const wait = deferred<Response>(); fetcher.mockImplementation((input, options) => String(input).endsWith("/confirm") ? wait.promise : server(input, options));
  const hook = mount(); await flush(); const accepted = vi.fn(); act(() => { void hook.result.current.confirm(accepted); }); await flush();
  expect(calls("/confirm", "POST")).toHaveLength(1);
  hook.rerender({ ...initialProps, projectId: projectB, taskId: taskB }); await flush();
  await act(async () => wait.resolve(json({ confirmationId: id(60), replayed: false }))); await flush();
  expect(accepted).not.toHaveBeenCalled(); expect(hook.result.current.task?.id).toBe(taskB); expect(hook.result.current.confirmed).toBeNull();
});

it("does not let a late old finally unlock a new workspace's pending write", async () => {
  const oldWrite = deferred<Response>(), newWrite = deferred<Response>(); let saves = 0;
  fetcher.mockImplementation((input, options) => String(input).endsWith("/drafts") && options?.method === "POST"
    ? (++saves === 1 ? oldWrite.promise : newWrite.promise) : server(input, options));
  const hook = mount(); await flush(); act(() => { void hook.result.current.generateCreative("old", ""); }); await flush();
  hook.rerender({ ...initialProps, projectId: projectB, taskId: taskB }); await flush();
  act(() => { void hook.result.current.generateCreative("current", ""); }); await flush(); expect(hook.result.current.busy).toBe(true);
  await act(async () => oldWrite.resolve(json(makeDraft()))); await flush(); expect(hook.result.current.busy).toBe(true);
  const current = hook.result.current; act(() => { current.newRequest(); void current.generateCreative("duplicate", ""); }); await flush(); expect(saves).toBe(2);
  await act(async () => newWrite.resolve(json({ code: "AI_OPERATIONS_PAUSED" }, 503))); await flush(); expect(hook.result.current.busy).toBe(false);
});

it("ignores an old pagination response after account A-B-A and does not reuse its cursor callback", async () => {
  tasks.clear(); const first = Array.from({ length: 50 }, (_, index) => makeTask(id(100 + index)));
  const cursor = requireValue(first.at(-1)).id, wait = deferred<Response>(); let paged = false;
  fetcher.mockImplementation((input, options) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/history")) return url.searchParams.has("after") ? (paged = true, wait.promise) : Promise.resolve(json({ items: first, nextAfter: cursor }));
    return server(input, options);
  });
  const props = { binding: bindingA, canvas: false }; const hook = mount(props); await flush(); expect(hook.result.current.history).toHaveLength(50);
  const old = hook.result.current; act(() => { void old.more("history"); }); await flush(); expect(paged).toBe(true);
  sessionBinding = bindingB; hook.rerender({ ...props, binding: bindingB }); await flush(); sessionBinding = bindingA; hook.rerender(props); await flush();
  await act(async () => wait.resolve(json({ items: [makeTask(id(200))], nextAfter: null }))); await flush();
  expect(hook.result.current.history).toHaveLength(50); expect(hook.result.current.historyAfter).toBe(cursor);
  const count = fetcher.mock.calls.length; await act(() => old.more("history")); await flush(); expect(fetcher.mock.calls).toHaveLength(count);
});

it("rejects a previous-page callback after pagination advances within the same lease", async () => {
  tasks.clear(); const first = Array.from({ length: 50 }, (_, index) => makeTask(id(100 + index))), cursor = requireValue(first.at(-1)).id;
  fetcher.mockImplementation((input, options) => {
    const url = new URL(String(input));
    return url.pathname.endsWith("/history") ? Promise.resolve(json(url.searchParams.has("after")
      ? { items: [makeTask(id(200))], nextAfter: null } : { items: first, nextAfter: cursor })) : server(input, options);
  });
  const hook = mount({ binding: bindingA, canvas: false }); await flush(); const old = hook.result.current;
  await act(() => old.more("history")); await flush(); expect(hook.result.current.history.map(item => item.id)).toEqual([id(200)]);
  const count = fetcher.mock.calls.length; await act(() => old.more("history")); await flush(); expect(fetcher.mock.calls).toHaveLength(count);
});

it("allows a current connection error to refresh without allowing an older error callback to clear it", async () => {
  const hook = mount(); await flush(); const old = hook.result.current;
  fetcher.mockImplementation((input, options) => String(input).endsWith("/policies") ? Promise.resolve(json({ code: "INTERNAL_ERROR" }, 500)) : server(input, options));
  act(() => hook.result.current.refresh()); await flush(); expect(hook.result.current.error).not.toBeNull(); const error = hook.result.current.error;
  act(old.dismissError); expect(hook.result.current.error).toBe(error);
  fetcher.mockImplementation(server); act(() => hook.result.current.refresh()); await flush(); expect(hook.result.current.error).toBeNull(); expect(hook.result.current.task?.id).toBe(taskA);
});

it("does not re-expose a disposed client while a hidden Suspense tree reconnects", async () => {
  const wait = deferred<void>(), connection = deferred<Response>(), setters: ((hidden: boolean) => void)[] = [];
  const observe = vi.fn<(value: Workspace) => void>(), latest = () => requireValue(observe.mock.calls.at(-1)?.[0]);
  function Consumer({ hidden }: { hidden: boolean }) {
    const value = useWorkspace(initialProps); observe(value);
    if (hidden) throw wait.promise; return null;
  }
  function Host() { const [hidden, set] = useState(false); useLayoutEffect(() => { setters.push(set); }, [set]); return <Suspense fallback={<span>hidden</span>}><Consumer hidden={hidden} /></Suspense>; }
  render(<Host />); await flush(); expect(latest().client).not.toBeNull();
  act(() => requireValue(setters.at(-1))(true)); await flush();
  clearAgentReads();  // The 30 s session cache (2026-11-09) has expired: the reconnect must read the session again.
  fetcher.mockImplementation((input, options) => String(input).endsWith("/session") ? connection.promise : server(input, options));
  act(() => requireValue(setters.at(-1))(false)); await flush(); expect(latest().client).toBeNull();
  await act(async () => connection.resolve(json({ accountId: id(1) }))); await flush(); expect(latest().client).not.toBeNull();
});

it("permits explicit recovery after the first connection fails without automatic writes", async () => {
  fetcher.mockImplementation((input, options) => String(input).endsWith("/session") ? Promise.resolve(json({ code: "INTERNAL_ERROR" }, 500)) : server(input, options));
  const hook = mount(); await flush(); expect(hook.result.current.loading).toBe(false); expect(hook.result.current.client).toBeNull(); expect(hook.result.current.error).not.toBeNull();
  fetcher.mockImplementation(server); act(() => hook.result.current.refresh()); await flush();
  expect(hook.result.current.error).toBeNull(); expect(hook.result.current.task?.id).toBe(taskA); expect(writes()).toHaveLength(0);
  await act(() => hook.result.current.confirm()); await flush(); expect(writes()).toHaveLength(1);
});

it("dismissing an absent error does not postpone an already scheduled task poll", async () => {
  tasks.set(taskA, makeTask(taskA, projectA, false)); const hook = mount(); await flush(); const count = calls(taskA, "GET").length;
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); }); act(() => hook.result.current.dismissError());
  await act(async () => { await vi.advanceTimersByTimeAsync(500); }); await flush(); expect(calls(taskA, "GET")).toHaveLength(count + 1);
});

it("opens the selected display draft instead of the newest history task and never resubmits it", async () => {
  tasks.clear();
  const display = (key: string): AgentTask => ({ ...makeTask(key), agent: "display", design: null,
    assets: [{ id: id(91), kind: "model_display", contentPath: "/api/ai/display-results/" + key + "/assets/" + id(91) + "/content", expiresAt: new Date(Date.now() + 300_000).toISOString() }] });
  tasks.set(taskB, display(taskB)); tasks.set(taskA, display(taskA));
  const source = { version: 1 as const, accountId: id(1), projectId: projectA, agent: "display" as const, id: taskA };
  const hook = renderHook(() => useAgentWorkspace(bindingA, "display", source, { canvas: true }), { wrapper });
  await flush();
  expect(hook.result.current.error).toBeNull();
  expect(hook.result.current.task?.id).toBe(taskA);
  expect(writes()).toHaveLength(0);
});

it("fresh studio ignores terminal history but still reconciles a running display without a new write", async () => {
  tasks.clear();
  const display: AgentTask = { ...makeTask(taskA), agent: "display", state: "unavailable", design: null, assets: [], canCancel: false };
  tasks.set(taskA, display);
  const hook = renderHook(() => useAgentWorkspace(bindingA, "display", undefined, { canvas: true, restoreCanvasHistory: false }), { wrapper });
  await flush(); expect(hook.result.current.task).toBeNull(); expect(hook.result.current.error).toBeNull(); expect(writes()).toHaveLength(0);
  tasks.set(taskA, { ...display, state: "queued", canCancel: true });
  act(() => hook.result.current.refresh()); await flush();
  expect(hook.result.current.task?.id).toBe(taskA); expect(hook.result.current.task?.state).toBe("queued"); expect(writes()).toHaveLength(0);
});
