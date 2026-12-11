import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppState, nativeEvents } from "./native-test-boundary";
import { agentWorkspaceCopy as copy } from "../src/shared/messages/agentWorkspace";
import type { AgentDraft, AgentTask, CreateCommand } from "../src/shared/ai/agentClient";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient";

const harness = vi.hoisted(() => ({ binding: "synthetic-session-account-A", accountId: "80000000-0000-4000-8000-000000000001", request: vi.fn() }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: { requestWithMetadata: harness.request, request: vi.fn() } }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({
  status: "authenticated", operation: null, sessionBinding: harness.binding,
  accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } },
}) }));
import { ConnectedCreateScreen } from "../src/features/create/ConnectedCreateScreen";
import { AgentWorkspaceScreen } from "../src/features/agents/AgentWorkspaceScreen";
import { creativeCanvasConstraints } from "../src/features/create/creativeCanvasInput";

const uuid = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const terms = { creative: { priceVersion: "creative-v1", credits: 1, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const },
  display: { priceVersion: "display-v1", credits: 2, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const } };
const flush = async () => { await act(async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); }); };
function setup() {
  const tasks = new Map<string, AgentTask>(), drafts = new Map<string, AgentDraft>();
  const controls = { loseSave: false, loseSubmit: false, rejectSubmit: "", imageDelay: null as Promise<void> | null };
  const image = { dataUri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/mF8AAAAASUVORK5CYII=", expiresAt: new Date(Date.now() + 2000).toISOString() };
  const models = [{ id: uuid(50), title: "系统模特 A", contentPath: `/api/ai/system-models/${uuid(50)}/content` }];
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    options.assertSessionBinding?.();
    expect(options.expectedSessionBinding).toBe(harness.binding);
    const result = (data: unknown, status = 200) => ({ data: structuredClone(data), status });
    if (path.endsWith("/session")) return result({ accountId: harness.accountId });
    if (path.endsWith("/policies")) return result(terms);
    if (path.includes("/history")) return result({ items: [...tasks.values()].reverse(), nextAfter: null });
    if (path === "/api/ai/system-models") return result({ models, nextAfter: null });
    if (options.responseType === "private-image") { if (controls.imageDelay) await controls.imageDelay; return result(image); }
    if (path.endsWith("/drafts") && options.method === "GET") return result({ items: [...drafts.values()].filter(d => !tasks.has(d.command.body.idempotencyKey) && d.command.accountId === harness.accountId), nextAfter: null });
    if (path.endsWith("/drafts") && options.method === "POST") {
      const command = options.body as CreateCommand;
      const draft = { command, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 604800000).toISOString() };
      drafts.set(command.body.idempotencyKey, draft);
      if (controls.loseSave) { controls.loseSave = false; throw Error("lost save receipt"); }
      return result(draft);
    }
    if (path.endsWith("/submit")) {
      if (controls.rejectSubmit) throw Object.assign(Error("submission rejected"), { code: controls.rejectSubmit });
      const id = path.split("/").at(-2)!, command = drafts.get(id)!.command, prior = tasks.get(id);
      const task: AgentTask = { id, agent: command.agent, projectId: command.body.input.projectId, state: "queued", canCancel: true,
        dispatchExpiresAt: new Date(Date.now() + 300000).toISOString(), reason: null, submissionState: null, taskVersion: null,
        updatedAt: new Date().toISOString(), assets: [], design: null, billing: { ...terms[command.agent], state: "reserved" } };
      // Task billing has a deliberately narrower public shape than quote terms.
      const billing = { priceVersion: command.terms.priceVersion, credits: command.terms.credits, undeliveredPolicy: command.terms.undeliveredPolicy, state: "reserved" as const };
      tasks.set(id, prior ?? { ...task, billing });
      if (controls.loseSubmit) { controls.loseSubmit = false; throw Error("lost task receipt"); }
      return result({ item: tasks.get(id), replayed: !!prior }, 202);
    }
    if (path.endsWith("/confirm")) return result({ confirmationId: uuid(60), replayed: false });
    if (path.endsWith("/cancel")) {
      const id = path.split("/").at(-2)!, task = tasks.get(id)!;
      const item: AgentTask = { ...task, state: "cancelled", canCancel: false, billing: { ...task.billing, state: "released" } }; tasks.set(id, item);
      return result({ item, replayed: false, resolution: { generationId: id, reason: "user_cancelled", resolvedAt: new Date().toISOString(), releasedCredits: task.billing.credits } });
    }
    const task = tasks.get(path.split("/").at(-1)!);
    if (task) return result(task);
    throw Object.assign(Error("unavailable"), { code: "AI_AGENT_APP_TASK_NOT_FOUND" });
  });
  function complete(id: string) {
    const task = tasks.get(id)!;
    const assets: AgentTask["assets"] = task.agent === "creative" ? [{ id, kind: "design", expiresAt: new Date(Date.now() + 300000).toISOString(), contentPath: `/api/ai/private-results/${id}/content` }]
      : ["model_display", "scene"].map((kind, index) => ({ id: uuid(70 + index), kind: kind as "model_display" | "scene", expiresAt: new Date(Date.now() + 300000).toISOString(), contentPath: `/api/ai/display-results/${id}/assets/${uuid(70 + index)}/content` }));
    tasks.set(id, { ...task, state: "completed", canCancel: false, taskVersion: 3, billing: { ...task.billing, state: "charged" }, assets,
      design: task.agent === "creative" ? { taskId: uuid(80), taskVersion: 3, identitySha256: "a".repeat(64) } : null });
  }
  return { tasks, drafts, controls, complete, image, models };
}
const writes = () => harness.request.mock.calls.filter(call => call[1].method === "POST");
beforeEach(() => { vi.useFakeTimers(); AppState.currentState = "active"; harness.binding = "synthetic-session-account-A"; harness.accountId = uuid(1); harness.request.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("restores saved canvas attributes without substituting current canvas choices or posting again", async () => {
  const h = setup();
  const constraints = creativeCanvasConstraints({material:"轻量棉",tone:"雾灰",accent:"冷白",size:"L",engraving:"",position:"袖口"}, "");
  expect(constraints).toContain("图案位置：袖口");
  expect(constraints.some(value => value.includes("定制文字") || value.includes("风格参考"))).toBe(false);
  const view = render(<ConnectedCreateScreen onOpenAccount={() => undefined} canvasDraft={{name:"",prompt:"宽松外套",productType:"外套",constraints}} />);
  await flush(); fireEvent.click(view.getByRole("button", {name:copy.save})); await flush();
  const id = [...h.drafts.keys()][0]!;
  view.unmount();
  const restored = render(<ConnectedCreateScreen onOpenAccount={() => undefined} canvasDraft={{name:"",prompt:"不同的新想法",productType:"",constraints:["材质：尼龙"]}} />);
  await flush();
  fireEvent.click(restored.getByRole("button", {name:`${copy.openDraft} · ${id.slice(0,8)}`})); await flush();
  expect(restored.getByText(/材质：轻量棉/)).toBeDefined();
  expect(restored.queryByText(/材质：尼龙/)).toBeNull();
  expect(writes()).toHaveLength(1);
});

it("runs creation, design confirmation, independent display generation and history recovery through the actual screens and SDK", async () => {
  const h = setup(), onDisplay = vi.fn();
  const constraints = creativeCanvasConstraints({material:"尼龙",tone:"蓝色",accent:"银色",size:"M",engraving:"IDO",position:"胸前"}, "机能外套");
  const view = render(<ConnectedCreateScreen onOpenAccount={() => undefined} onDisplay={onDisplay} canvasDraft={{ name: "", prompt: "蓝色外套", productType: "服装", constraints }} />);
  await flush(); expect((view.getByLabelText(copy.prompt) as HTMLInputElement).value).toBe("蓝色外套"); expect(writes()).toHaveLength(0);
  fireEvent.click(view.getByRole("button", { name: copy.save })); await flush();
  expect(h.drafts.size).toBe(1); expect(h.tasks.size).toBe(0);
  const saved = [...h.drafts.values()][0]!.command;
  expect(saved.agent).toBe("creative");
  if (saved.agent !== "creative") throw Error("expected creative draft");
  expect(saved.body.input.constraints).toEqual(["材质：尼龙", "主配色：蓝色", "点缀色：银色", "尺码：M", "定制文字：IDO", "图案位置：胸前", "文字风格参考（未附图片）：机能外套"]);
  expect(view.getByText(/材质：尼龙/)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: copy.submit })); fireEvent.click(view.getByRole("button", { name: copy.submit })); await flush();
  const creativeId = [...h.tasks.keys()][0]!; expect(h.tasks.size).toBe(1); expect(writes().filter(call => call[0].endsWith("/submit"))).toHaveLength(1);
  h.complete(creativeId); await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  fireEvent.click(view.getByRole("button", { name: `${copy.preview} · ${copy.asset.design}` })); await flush();
  // The synthetic preview has expired by this point; a fresh read receives a new short lease.
  h.image.expiresAt = new Date(Date.now() + 2000).toISOString();
  fireEvent.click(view.getByRole("button", { name: `${copy.preview} · ${copy.asset.design}` })); await flush();
  expect(view.getByAltText(copy.asset.design)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: copy.confirm })); await flush();
  fireEvent.click(view.getByRole("button", { name: copy.display }));
  const source = onDisplay.mock.calls[0]![0]; expect(source.id).toBe(creativeId);
  view.rerender(<AgentWorkspaceScreen agent="display" onOpenAccount={() => undefined} source={source} />); await flush();
  fireEvent.click(view.getByRole("button", { name: copy.confirm })); await flush();
  const confirmations = writes().filter(call => call[0].endsWith("/confirm")); expect(confirmations).toHaveLength(2);
  expect(confirmations[0]![1].body).toEqual(confirmations[1]![1].body);
  fireEvent.click(view.getByRole("button", { name: `${copy.selectModel} · 系统模特 A` }));
  fireEvent.change(view.getByLabelText(copy.scene), { target: { value: "自然光摄影棚" } });
  fireEvent.click(view.getByRole("button", { name: copy.save })); await flush();
  const displayDraft = [...h.drafts.values()].find(d => d.command.agent === "display")!;
  expect(displayDraft.command.body.input).toMatchObject({ projectId: source.projectId, modelId: uuid(50), selection: { confirmationId: uuid(60), outputs: ["model_display", "scene"] } });
  fireEvent.click(view.getByRole("button", { name: copy.submit })); await flush(); h.complete(displayDraft.command.body.idempotencyKey);
  fireEvent.click(view.getByRole("button", { name: copy.refreshTask })); await flush();
  expect(view.getByRole("button", { name: `${copy.preview} · ${copy.asset.model_display}` })).toBeDefined();
  expect(view.getByRole("button", { name: `${copy.preview} · ${copy.asset.scene}` })).toBeDefined();
  const before = writes().length; view.unmount();
  const restored = render(<AgentWorkspaceScreen agent="display" onOpenAccount={() => undefined} />); await flush();
  expect(restored.getByRole("button", { name: new RegExp(`${copy.openTask} · AI 展示`) })).toBeDefined(); expect(writes()).toHaveLength(before);
});

it.each(["save", "submit"])("recovers a lost %s receipt from the server without automatically generating", async lost => {
  const h = setup(); h.controls.loseSave = lost === "save"; h.controls.loseSubmit = lost === "submit";
  const view = render(<ConnectedCreateScreen onOpenAccount={() => undefined} canvasDraft={{ name: "", prompt: "原请求", productType: "" }} />); await flush();
  fireEvent.click(view.getByRole("button", { name: copy.save })); await flush();
  if (lost === "submit") { fireEvent.click(view.getByRole("button", { name: copy.submit })); await flush(); }
  expect(view.getByText(copy.error.generic)).toBeDefined(); const before = writes().length;
  if (lost === "submit") expect((view.getByRole("button", { name: copy.newRequest }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(view.getByRole("button", { name: copy.refresh })); await flush(); expect(writes()).toHaveLength(before);
  const draft = [...h.drafts.values()][0]!;
  if (lost === "save") {
    fireEvent.click(view.getByRole("button", { name: `${copy.openDraft} · ${draft.command.body.idempotencyKey.slice(0, 8)}` }));
    fireEvent.click(view.getByRole("button", { name: copy.submit })); await flush();
  } else {
    fireEvent.click(view.getByRole("button", { name: new RegExp(copy.openTask) })); await flush();
  }
  expect(h.tasks.size).toBe(1); expect(writes().filter(call => call[0].endsWith("/submit"))).toHaveLength(1);
});

it("clears private images on expiry, background and account replacement, and never replays a mutation on foreground", async () => {
  const h = setup();
  const view = render(<ConnectedCreateScreen onOpenAccount={() => undefined} canvasDraft={{ name: "", prompt: "私有设计", productType: "" }} />); await flush();
  fireEvent.click(view.getByRole("button", { name: copy.save })); await flush(); fireEvent.click(view.getByRole("button", { name: copy.submit })); await flush();
  h.complete([...h.tasks.keys()][0]!); fireEvent.click(view.getByRole("button", { name: copy.refreshTask })); await flush();
  fireEvent.click(view.getByRole("button", { name: `${copy.preview} · ${copy.asset.design}` })); await flush(); expect(view.getByAltText(copy.asset.design)).toBeDefined();
  await act(async () => { await vi.advanceTimersByTimeAsync(2001); }); expect(view.queryByAltText(copy.asset.design)).toBeNull();
  h.image.expiresAt = new Date(Date.now() + 2000).toISOString();
  let release!: () => void; h.controls.imageDelay = new Promise(resolve => { release = resolve; });
  fireEvent.click(view.getByRole("button", { name: `${copy.preview} · ${copy.asset.design}` })); await flush();
  const imageRead = harness.request.mock.calls.findLast(call => call[1].responseType === "private-image")!;
  const before = writes().length;
  act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(listener => listener("background")); }); await flush();
  expect(imageRead[1].signal.aborted).toBe(true); release(); await flush(); expect(view.queryByAltText(copy.asset.design)).toBeNull();
  act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(listener => listener("active")); }); await flush();
  expect(writes()).toHaveLength(before); expect(view.queryByAltText(copy.asset.design)).toBeNull();
  harness.binding = "synthetic-session-account-B"; harness.accountId = uuid(2); h.tasks.clear();
  view.rerender(<ConnectedCreateScreen onOpenAccount={() => undefined} />); await flush();
  expect(view.getByText(copy.historyEmpty)).toBeDefined(); expect(view.queryByText("私有设计")).toBeNull(); expect(writes()).toHaveLength(before);
});

it("cancels only on explicit user request and displays authoritative released credits", async () => {
  const h = setup(); const view = render(<ConnectedCreateScreen onOpenAccount={() => undefined} canvasDraft={{ name: "", prompt: "取消设计", productType: "" }} />); await flush();
  fireEvent.click(view.getByRole("button", { name: copy.save })); await flush(); fireEvent.click(view.getByRole("button", { name: copy.submit })); await flush();
  fireEvent.click(view.getByRole("button", { name: copy.cancel })); await flush();
  expect([...h.tasks.values()][0]!.state).toBe("cancelled"); expect(view.getByText(/额度已释放/)).toBeDefined();
  expect(writes().filter(call => call[0].endsWith("/cancel"))).toHaveLength(1);
});

it.each(["AI_AGENT_APP_PRICE_CHANGED", "AI_AGENT_DRAFT_UNAVAILABLE", "AI_CREDITS_INSUFFICIENT"])("allows revising a request after the server explicitly rejects admission: %s", async code => {
  const h = setup(); h.controls.rejectSubmit = code;
  const view = render(<ConnectedCreateScreen onOpenAccount={() => undefined} canvasDraft={{ name: "", prompt: "需修改的请求", productType: "" }} />); await flush();
  fireEvent.click(view.getByRole("button", { name: copy.save })); await flush(); fireEvent.click(view.getByRole("button", { name: copy.submit })); await flush();
  expect(h.tasks.size).toBe(0);
  const button = view.getByRole("button", { name: copy.newRequest }) as HTMLButtonElement; expect(button.disabled).toBe(false);
  fireEvent.click(button); expect((view.getByLabelText(copy.prompt) as HTMLInputElement).value).toBe("需修改的请求");
  expect(writes()).toHaveLength(2);
});
