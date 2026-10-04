import { StrictMode, Suspense, startTransition, type ReactNode } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DesignerClient } from "../src/shared/ai/designerClient/types";
import type { DesignerDraft, DesignerWorkspaceClient } from "../src/shared/ai/designerWorkspaceClient";
import { createDesignerDraftWorkspace, type DesignerDraftWorkspace } from "../src/features/create/designerDraftWorkspace";
import { useDesignerSession } from "../src/features/create/useDesignerSession";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { AppState, nativeEvents } from "./native-test-boundary";
import { designerSession, designerTemplate, designerUuid } from "./designer-fixtures";

const workspaces: DesignerDraftWorkspace[] = [];
type SessionView = ReturnType<typeof useDesignerSession>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}
const flush = async () => { await act(async () => { for (let n = 0; n < 50; n++) await Promise.resolve(); }); };
let focused = true;
function Focus({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function activity(state: "active" | "background") {
  act(() => { AppState.currentState = state; nativeEvents.activity.forEach(listener => listener(state)); });
}
function setup(resumeId?: string) {
  const sessions = new Map<string, ReturnType<typeof designerSession>>(), drafts = new Map<string, DesignerDraft>();
  if (resumeId) sessions.set(resumeId, designerSession({ id: resumeId, projectId: resumeId, generationContinuationEnabled: true }));
  const client = {
    latest: vi.fn<DesignerClient["latest"]>(async () => null),
    get: vi.fn<DesignerClient["get"]>(async id => sessions.get(id)!),
    create: vi.fn<DesignerClient["create"]>(async (_template, attributes, id) => {
      const session = designerSession({ id, projectId: id, attributes, generationContinuationEnabled: true }); sessions.set(id, session); return session;
    }),
    turn: vi.fn<DesignerClient["turn"]>(async (session, input) => {
      const next = designerSession({ ...session, version: session.version + 1, attributes: input.attributes,
        messages: [...session.messages, { id: input.idempotencyKey, role: "user", content: input.message, createdAt: new Date().toISOString() }],
        generationIntent: { id: input.idempotencyKey, state: "needs_clarification", failureCode: null, taskId: null } });
      sessions.set(next.id, next); return next;
    }),
    generate: vi.fn<DesignerClient["generate"]>(), generation: vi.fn<DesignerClient["generation"]>(),
  } satisfies DesignerClient;
  const storage = {
    readDraft: vi.fn<DesignerWorkspaceClient["readDraft"]>(async id => drafts.get(id) ?? null),
    saveDraft: vi.fn<DesignerWorkspaceClient["saveDraft"]>(async (id, input) => {
      const draft = { sessionId: id, text: input.text, attributes: input.attributes, revision: input.expectedRevision + 1,
        pendingTurnId: input.pendingTurnId ?? null, updatedAt: new Date().toISOString() };
      drafts.set(id, draft); return draft;
    }),
    credits: vi.fn<DesignerWorkspaceClient["credits"]>(), drafts: vi.fn<DesignerWorkspaceClient["drafts"]>(), templates: vi.fn<DesignerWorkspaceClient["templates"]>(),
  } satisfies DesignerWorkspaceClient;
  const workspace = createDesignerDraftWorkspace("synthetic-designer-account-A", designerTemplate, client, storage, resumeId);
  workspaces.push(workspace);
  return { workspace, client, storage, drafts, sessions };
}
const saved = (id: string): DesignerDraft => ({ sessionId: id, text: "已存草稿", attributes: { tone: "银色" }, revision: 1, updatedAt: new Date().toISOString(), pendingTurnId: null });
beforeEach(() => { focused = true; AppState.currentState = "active"; vi.useFakeTimers(); });
afterEach(async () => {
  cleanup();
  await act(async () => { for (const workspace of workspaces) { await workspace.flush(); workspace.controller.suspend(); } });
  workspaces.length = 0; vi.useRealTimers(); vi.restoreAllMocks();
});

it("accepts synchronous local input before initial activation completes", () => {
  const h = setup();
  const hook = renderHook(() => useDesignerSession(h.workspace, true), { wrapper: Focus });
  expect(hook.result.current.loading).toBe(true);
  act(() => { hook.result.current.setDraft("立即输入的新描述"); hook.result.current.setAttributes({ tone: "蓝色" }); });
  expect(hook.result.current).toMatchObject({ draft: "立即输入的新描述", attributes: { tone: "蓝色" } });
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});

it("allows current visible local edits while networking is disabled without enabling submit or refresh", async () => {
  const h = setup();
  const hook = renderHook(() => useDesignerSession(h.workspace, false), { wrapper: Focus });
  act(() => { hook.result.current.setDraft("等待模板时继续输入"); hook.result.current.setAttributes({ tone: "灰色" }); });
  expect(hook.result.current).toMatchObject({ active: false, draft: "等待模板时继续输入", attributes: { tone: "灰色" } });
  await act(async () => { await hook.result.current.submit("creative-v1"); await hook.result.current.refresh(); });
  expect(h.storage.readDraft).not.toHaveBeenCalled(); expect(h.client.get).not.toHaveBeenCalled();
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(449); }); expect(h.storage.saveDraft).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(h.storage.saveDraft).toHaveBeenCalledTimes(1);
  expect(h.drafts.get(h.workspace.id)).toMatchObject({ text: "等待模板时继续输入", attributes: { tone: "灰色" } });
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});

it.each(["focus", "foreground", "enabled", "workspace", "unmount"] as const)("does not reactivate after refresh initialization outlives %s", async change => {
  const h = setup(designerUuid(201)), other = setup(), read = deferred<DesignerDraft | null>();
  h.storage.readDraft.mockRejectedValueOnce(Error("synthetic offline")).mockImplementationOnce(() => read.promise);
  const activate = vi.spyOn(h.workspace.controller, "activate");
  const hook = renderHook(({ workspace, enabled }) => useDesignerSession(workspace, enabled), {
    initialProps: { workspace: h.workspace, enabled: true }, wrapper: Focus,
  }); await flush();
  expect(hook.result.current.draftError).not.toBeNull();
  let refreshing!: Promise<void>; act(() => { refreshing = hook.result.current.refresh(); }); await flush();
  expect(h.storage.readDraft).toHaveBeenCalledTimes(2);
  if (change === "focus") { focused = false; hook.rerender({ workspace: h.workspace, enabled: true }); }
  else if (change === "foreground") activity("background");
  else if (change === "enabled") hook.rerender({ workspace: h.workspace, enabled: false });
  else if (change === "workspace") hook.rerender({ workspace: other.workspace, enabled: true });
  else hook.unmount();
  await act(async () => { read.resolve(saved(h.workspace.id)); await refreshing; }); await flush();
  expect(h.workspace.controller.snapshot().draft).toBe("已存草稿");
  expect(h.workspace.initialized()).toBe(true);
  expect(activate).not.toHaveBeenCalled(); expect(h.client.get).not.toHaveBeenCalled();
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});

const staleActions: readonly [string, (view: SessionView) => void | Promise<void>][] = [
  ["setDraft", view => view.setDraft("过期修改")], ["setAttributes", view => view.setAttributes({ tone: "过期属性" })],
  ["submit", view => view.submit("creative-v1", "过期提交")], ["refresh", view => view.refresh()],
];
it.each(staleActions)("fences a previously effective %s across a workspace A-B-A visit while preserving A's draft", async (_name, invoke) => {
  const a = setup(), b = setup();
  const hook = renderHook(({ workspace }) => useDesignerSession(workspace, true), { initialProps: { workspace: a.workspace }, wrapper: Focus }); await flush();
  act(() => { hook.result.current.setDraft("A未发送的输入"); hook.result.current.setAttributes({ tone: "银色" }); });
  const old = hook.result.current; expect(a.workspace.controller.snapshot().draft).toBe("A未发送的输入");
  hook.rerender({ workspace: b.workspace }); await flush();
  act(() => hook.result.current.setDraft("B未发送的输入"));
  hook.rerender({ workspace: a.workspace }); await flush();
  const reads = a.client.get.mock.calls.length, writes = a.storage.saveDraft.mock.calls.length;
  await act(async () => { await invoke(old); }); await flush();
  expect(a.workspace.controller.snapshot()).toMatchObject({ draft: "A未发送的输入", attributes: { tone: "银色" } });
  expect(b.workspace.controller.snapshot().draft).toBe("B未发送的输入");
  expect(a.client.get).toHaveBeenCalledTimes(reads); expect(a.storage.saveDraft).toHaveBeenCalledTimes(writes);
  expect(a.client.turn).not.toHaveBeenCalled(); expect(a.client.generate).not.toHaveBeenCalled();
  act(() => hook.result.current.setDraft("A当前编辑")); expect(hook.result.current.draft).toBe("A当前编辑");
});

it.each(["focus", "foreground", "enabled", "unmount"] as const)("rejects all old UI actions after %s while cleanup persists the latest legitimate input", async change => {
  const h = setup();
  const hook = renderHook(({ enabled }) => useDesignerSession(h.workspace, enabled), { initialProps: { enabled: true }, wrapper: Focus }); await flush();
  act(() => { hook.result.current.setDraft("离开前输入"); hook.result.current.setAttributes({ tone: "蓝色" }); }); const old = hook.result.current;
  if (change === "focus") { focused = false; hook.rerender({ enabled: true }); }
  else if (change === "foreground") activity("background");
  else if (change === "enabled") hook.rerender({ enabled: false });
  else hook.unmount();
  await flush(); expect(h.drafts.get(h.workspace.id)).toMatchObject({ text: "离开前输入", attributes: { tone: "蓝色" } });
  const writes = h.storage.saveDraft.mock.calls.length;
  for (const [, invoke] of staleActions) await act(async () => { await invoke(old); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(h.workspace.controller.snapshot()).toMatchObject({ draft: "离开前输入", attributes: { tone: "蓝色" } });
  expect(h.storage.saveDraft).toHaveBeenCalledTimes(writes); expect(h.client.turn).not.toHaveBeenCalled();
});

it("keeps a disabled render's callbacks inert after the same workspace becomes enabled", async () => {
  const h = setup();
  const hook = renderHook(({ enabled }) => useDesignerSession(h.workspace, enabled), { initialProps: { enabled: false }, wrapper: Focus });
  const disabled = hook.result.current; hook.rerender({ enabled: true }); await flush();
  act(() => hook.result.current.setDraft("当前草稿"));
  for (const [, invoke] of staleActions) await act(async () => { await invoke(disabled); });
  expect(h.workspace.controller.snapshot().draft).toBe("当前草稿"); expect(h.client.turn).not.toHaveBeenCalled();
});

it("preserves debounce, cleanup flush and same-workspace remount without reviving the old view's callbacks", async () => {
  const h = setup();
  const wrapper = ({ children }: { children: ReactNode }) => <StrictMode><Focus>{children}</Focus></StrictMode>;
  const first = renderHook(() => useDesignerSession(h.workspace, true), { wrapper }); await flush();
  expect(first.result.current.loading).toBe(false);
  act(() => { first.result.current.setDraft("保留空格  "); first.result.current.setAttributes({ tone: "灰色" }); });
  const old = first.result.current;
  await act(async () => { await vi.advanceTimersByTimeAsync(449); }); expect(h.storage.saveDraft).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); }); expect(h.storage.saveDraft).toHaveBeenCalledTimes(1);
  act(() => first.result.current.setDraft("退出前新输入")); first.unmount(); await flush();
  expect(h.drafts.get(h.workspace.id)?.text).toBe("退出前新输入");
  const second = renderHook(() => useDesignerSession(h.workspace, true), { wrapper }); await flush();
  expect(second.result.current.draft).toBe("退出前新输入");
  for (const [, invoke] of staleActions) await act(async () => { await invoke(old); });
  expect(second.result.current.draft).toBe("退出前新输入"); expect(h.client.turn).not.toHaveBeenCalled();
  act(() => second.result.current.setDraft("当前会话可继续编辑")); expect(second.result.current.draft).toBe("当前会话可继续编辑");
});

it("retains initialize errors and retries through the current view without a paid command", async () => {
  const h = setup(designerUuid(202)); h.storage.readDraft.mockRejectedValueOnce(Error("synthetic read failure")).mockResolvedValueOnce(saved(h.workspace.id));
  const hook = renderHook(() => useDesignerSession(h.workspace, true), { wrapper: Focus }); await flush();
  expect(hook.result.current.draftError).not.toBeNull();
  await act(async () => { await hook.result.current.refresh(); }); await flush();
  expect(hook.result.current).toMatchObject({ draft: "已存草稿", draftError: null, loading: false });
  expect(h.client.get).toHaveBeenCalledTimes(1); expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});

it("does not flush or overwrite a new visit when an older authority refresh completes late", async () => {
  const h = setup(designerUuid(205)), late = deferred<ReturnType<typeof designerSession>>();
  const hook = renderHook(() => useDesignerSession(h.workspace, true), { wrapper: Focus }); await flush();
  const persist = vi.spyOn(h.workspace, "flush");
  h.client.get.mockImplementationOnce(() => late.promise);
  let refreshing!: Promise<void>; act(() => { refreshing = hook.result.current.refresh(); }); await flush();
  expect(h.client.get).toHaveBeenCalledTimes(2);
  const latest = designerSession({ id: h.workspace.id, projectId: h.workspace.id, version: 3 }); h.sessions.set(h.workspace.id, latest);
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(h.client.get).toHaveBeenCalledTimes(3); expect(hook.result.current.session?.version).toBe(3);
  expect(persist).toHaveBeenCalledTimes(1);
  await act(async () => { late.resolve({ ...latest, version: 2 }); await refreshing; }); await flush();
  expect(hook.result.current.session?.version).toBe(3); expect(persist).toHaveBeenCalledTimes(1);
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});

it("keeps unresolved pending-turn drafts blocked and flushes only already initialized drafts", async () => {
  const h = setup(designerUuid(203));
  h.storage.readDraft.mockResolvedValue({ ...saved(h.workspace.id), pendingTurnId: designerUuid(204) });
  const hook = renderHook(() => useDesignerSession(h.workspace, true), { wrapper: Focus }); await flush();
  await act(async () => { await hook.result.current.refresh(); await hook.result.current.submit("creative-v1"); });
  expect(hook.result.current.draftError).toContain("发送结果待确认"); expect(h.workspace.initialized()).toBe(false);
  hook.unmount(); await flush();
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled(); expect(h.storage.saveDraft).not.toHaveBeenCalled();
});

it("lets only the current view submit once with its retained draft and attributes", async () => {
  const h = setup();
  const hook = renderHook(() => useDesignerSession(h.workspace, true), { wrapper: Focus }); await flush();
  act(() => { hook.result.current.setDraft("银色外套"); hook.result.current.setAttributes({ tone: "银色" }); });
  await act(async () => { await hook.result.current.submit("creative-v1"); });
  expect(h.client.turn).toHaveBeenCalledTimes(1); expect(h.client.turn.mock.calls[0]![1]).toMatchObject({ message: "银色外套", attributes: { tone: "银色" } });
  expect(h.client.generate).not.toHaveBeenCalled();
});

it.each(["workspace", "enabled"] as const)("does not let an uncommitted Suspense %s render edit the active workspace", async change => {
  const a = setup(), b = setup(), pending = new Promise<never>(() => undefined);
  const observations = vi.fn<(workspace: DesignerDraftWorkspace, enabled: boolean, view: SessionView) => void>();
  const latest = () => observations.mock.calls.findLast(([workspace, enabled]) => workspace === a.workspace && enabled)![2];
  function Probe({ workspace, enabled }: { workspace: DesignerDraftWorkspace; enabled: boolean }) {
    const view = useDesignerSession(workspace, enabled); observations(workspace, enabled, view);
    if (workspace === b.workspace || !enabled) throw pending;
    return <div data-testid="draft">{view.draft}</div>;
  }
  const tree = (workspace: DesignerDraftWorkspace, enabled = true) => <Suspense fallback={<div>pending</div>}><Focus><Probe workspace={workspace} enabled={enabled} /></Focus></Suspense>;
  const view = render(tree(a.workspace)); await flush(); act(() => latest().setDraft("可见草稿"));
  const next = change === "workspace" ? b.workspace : a.workspace, enabled = change !== "enabled";
  act(() => startTransition(() => view.rerender(tree(next, enabled))));
  const stale = observations.mock.calls.findLast(([workspace, active]) => workspace === next && active === enabled)![2];
  for (const [, invoke] of staleActions) await act(async () => { await invoke(stale); });
  expect(a.workspace.controller.snapshot().draft).toBe("可见草稿"); expect(b.workspace.controller.snapshot().draft).toBe("");
  expect(a.client.turn).not.toHaveBeenCalled(); expect(b.client.turn).not.toHaveBeenCalled();
  act(() => startTransition(() => view.rerender(tree(a.workspace)))); await flush();
  act(() => latest().setDraft("继续当前编辑")); expect(view.getByTestId("draft").textContent).toBe("继续当前编辑");
});
