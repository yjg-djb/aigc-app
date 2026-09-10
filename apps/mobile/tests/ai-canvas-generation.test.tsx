import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { AppState, nativeEvents, emitKeyboard } from "./native-test-boundary";
import { agentWorkspaceCopy as copy } from "../src/shared/messages/agentWorkspace";
import type { AgentDraft, AgentTask, CreateCommand } from "../src/shared/ai/agentClient";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient";
import type { DesignerSession, DesignerTemplate, DesignerTurnInput, DesignerGenerateInput } from "../src/shared/ai/designerClient/types";
import { designerSession, designerTask, readyDesign } from "./designer-fixtures";

vi.hoisted(() => { Object.assign(globalThis, { require: () => 1 }); });
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => false }));
vi.mock("react-native", async importOriginal => ({ ...await importOriginal<Record<string, unknown>>(),
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <div role="dialog">{children}</div> : null,
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
  Pressable: ({ children, accessibilityLabel, accessibilityRole, accessibilityState, disabled, onPress }: { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; accessibilityState?: { selected?: boolean; busy?: boolean }; disabled?: boolean; onPress?: () => void }) => <button aria-label={accessibilityLabel} role={accessibilityRole} aria-selected={accessibilityState?.selected} aria-busy={accessibilityState?.busy} disabled={disabled} onClick={onPress}>{children}</button>,
}));
const harness = vi.hoisted(() => ({ binding: "synthetic-session-account-A", accountId: "80000000-0000-4000-8000-000000000001", request: vi.fn(), commerceRequest: vi.fn() }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: { requestWithMetadata: harness.request, request: harness.commerceRequest } }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({
  status: "authenticated", operation: null, sessionBinding: harness.binding,
  accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } },
}) }));
import { CreateScreen } from "../src/features/create/CreateScreen";
import { StudioScreen } from "../src/features/studio/StudioScreen";
import { aiCanvasCopy as canvasCopy } from "../src/shared/messages/aiCanvas";

const uuid = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const terms = { creative: { priceVersion: "creative-v1", credits: 1, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const },
  display: { priceVersion: "display-v1", credits: 2, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const } };
const flush = async () => { await act(async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); }); };
function setup() {
  const tasks = new Map<string, AgentTask>(), drafts = new Map<string, AgentDraft>();
  const sessions = new Map<string, DesignerSession>();
  const controls = { loseSave: false, loseSubmit: false, rejectSubmit: "", imageDelay: null as Promise<void> | null, imageFailure: false };
  const image = { dataUri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/mF8AAAAASUVORK5CYII=", expiresAt: new Date(Date.now() + 2000).toISOString() };
  harness.commerceRequest.mockResolvedValue({ items: [], cart_version: "1", item_limit: 50 });
  const models = [{ id: uuid(50), title: "系统模特 A", contentPath: `/api/ai/system-models/${uuid(50)}/content` }];
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    options.assertSessionBinding?.();
    expect(options.expectedSessionBinding).toBe(harness.binding);
    const result = (data: unknown, status = 200) => ({ data: structuredClone(data), status });
    if (path.startsWith("/api/ai/designer/sessions")) {
      const owned = [...sessions.entries()].filter(([key]) => key.startsWith(`${harness.accountId}:`)).map(([, value]) => value);
      if (path.includes("/latest?")) return result({ item: owned.find(s => s.template.id === new URL(path, "https://synthetic.invalid").searchParams.get("templateId")) ?? null });
      if (path === "/api/ai/designer/sessions") {
        const body = options.body as { template: DesignerTemplate; attributes: Record<string, string>; idempotencyKey: string };
        const session = designerSession({ id: body.idempotencyKey, projectId: body.idempotencyKey, attributes: body.attributes,
          template: { ...body.template, productId: body.template.productId ?? null, storeId: body.template.productId ? uuid(900) : null, storeName: body.template.productId ? "真实店铺" : null } });
        sessions.set(`${harness.accountId}:${session.id}`, session); return result({ item: session, replayed: false }, 201);
      }
      const id = path.split("/")[5]!, session = sessions.get(`${harness.accountId}:${id}`)!;
      if (path.endsWith("/turns")) {
        const body = options.body as DesignerTurnInput, design = readyDesign();
        const updated: DesignerSession = { ...session, version: session.version + 1, design, status: "idle", attributes: body.attributes,
          messages: [...session.messages, { id: body.idempotencyKey, role: "user", content: body.message, createdAt: new Date().toISOString() },
            { id: `${body.idempotencyKey}:assistant`, role: "assistant", content: design.reply, createdAt: new Date().toISOString() }] };
        sessions.set(`${harness.accountId}:${id}`, updated);
        if (controls.loseSave) { controls.loseSave = false; throw Error("lost turn receipt"); }
        return result({ item: updated, replayed: false }, 202);
      }
      if (path.endsWith("/generate")) {
        const body = options.body as DesignerGenerateInput;
        const task = designerTask(body.idempotencyKey, id); tasks.set(task.id, task);
        sessions.set(`${harness.accountId}:${id}`, { ...session, latestGeneration: { id: task.id, sessionVersion: session.version } });
        if (controls.loseSubmit) { controls.loseSubmit = false; throw Error("lost generation receipt"); }
        return result({ item: task, replayed: false }, 202);
      }
      return result(session);
    }
    if (path.endsWith("/session")) return result({ accountId: harness.accountId });
    if (path.endsWith("/policies")) return result(terms);
    if (path.includes("/history")) {
      const project = new URL(path, "https://synthetic.invalid").searchParams.get("projectId");
      return result({ items: [...tasks.values()].filter(task => task.projectId !== uuid(999) && (!project || task.projectId === project)).reverse(), nextAfter: null });
    }
    if (path === "/api/ai/system-models") return result({ models, nextAfter: null });
    if (options.responseType === "private-image") { if (controls.imageFailure) throw Object.assign(Error("invalid image response"), { code: "PRIVATE_IMAGE_RESPONSE_INVALID" }); if (controls.imageDelay) await controls.imageDelay; return result(image); }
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
  return { tasks, drafts, sessions, controls, complete, image, models };
}
const writes = () => harness.request.mock.calls.filter(call => call[1].method === "POST");
beforeEach(() => { vi.useFakeTimers(); AppState.currentState = "active"; harness.binding = "synthetic-session-account-A"; harness.accountId = uuid(1); harness.request.mockReset(); harness.commerceRequest.mockReset(); });
afterEach(() => { cleanup(); emitKeyboard(false); vi.useRealTimers(); });

const studioProps = { cartIds: [], onAddToCart: vi.fn(), onCheckout: vi.fn(), onMarket: vi.fn(), onOpenAccount: vi.fn(), onCreate: vi.fn() };
const creation = (onComplete = vi.fn(), onDisplay = vi.fn()) => <CreateScreen onComplete={onComplete} onDisplay={onDisplay} onOpenAccount={vi.fn()} />;
const enterPrompt = (view: ReturnType<typeof render>, prompt = "极简灰色夹克") => fireEvent.change(view.getByLabelText("创作描述"), { target: { value: prompt } });
const sendPrompt = (view: ReturnType<typeof render>) => fireEvent.keyDown(view.getByRole("textbox", { name: "创作描述" }), { key: "Enter" });
async function finishCreative(h: ReturnType<typeof setup>) {
  const id = [...h.tasks.keys()][0]!; h.complete(id);
  h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  return id;
}

it("text sends only a real designer turn; the existing generation button separately creates the image", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view); sendPrompt(view); await flush();
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1); expect(h.tasks.size).toBe(0);
  expect(view.getByText(readyDesign().reply)).toBeDefined(); expect(view.queryByText("选择一个设计方向")).toBeNull();
  expect(view.queryByText("真实场景与需求" )).toBeNull();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("");
  const turn = writes().find(call => call[0].endsWith("/turns"))!;
  expect(turn[1].body).toMatchObject({ attributes: {} });
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush(); expect(h.tasks.size).toBe(1);
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1);
});

it("switches templates without leaking another product's conversation or image and restores its draft", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view, "熔岩模板的设计");
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush(); await finishCreative(h);
  enterPrompt(view, "熔岩模板未发送的修改"); const count = writes().length;
  fireEvent.click(view.getByRole("button", { name: "切换模板" })); fireEvent.click(view.getByText("极昼冰川滑雪服")); await flush();
  expect(view.queryByAltText(canvasCopy.design)).toBeNull(); expect(view.queryByText("熔岩模板的设计")).toBeNull();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("");
  expect(writes()).toHaveLength(count);
  fireEvent.click(view.getByRole("button", { name: "切换模板" })); fireEvent.click(view.getByText("熔岩雪脊滑雪服")); await flush();
  expect(view.getByText("熔岩模板的设计")).toBeDefined(); expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("熔岩模板未发送的修改"); expect(writes()).toHaveLength(count);
});

it("passes real product identity to the server without treating bundled labels as commerce ownership", async () => {
  setup(); const productId = uuid(910);
  const view = render(<CreateScreen onComplete={vi.fn()} onOpenAccount={vi.fn()} initialTemplate={{ id: productId, productId, title: "真实商品", productType: "外套", category: "shop", source: "仅供页面展示的店名", sourceType: "商品", image: 1 }} />);
  await flush(); enterPrompt(view); sendPrompt(view); await flush();
  const body = writes().find(call => call[0] === "/api/ai/designer/sessions")![1].body;
  expect(body).toMatchObject({ template: { id: productId, productId, title: "真实商品", productType: "外套" }, attributes: {} });
  expect(body).not.toHaveProperty("template.source"); expect(body).not.toHaveProperty("template.storeId");
});

it("drops late replies after switching templates and only restores the owned server conversation on return", async () => {
  setup(); const handler = harness.request.getMockImplementation()!; let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => { const response = await handler(path, options); if (path.endsWith("/turns")) await held; return response; });
  const view = render(creation()); await flush(); enterPrompt(view, "只属于熔岩模板"); sendPrompt(view); await flush();
  fireEvent.click(view.getByRole("button", { name: "切换模板" })); fireEvent.click(view.getByText("极昼冰川滑雪服")); await flush();
  release(); await flush(); expect(view.queryByText("只属于熔岩模板")).toBeNull(); expect(view.queryByText(readyDesign().reply)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "切换模板" })); fireEvent.click(view.getByText("熔岩雪脊滑雪服")); await flush();
  expect(view.getByText("只属于熔岩模板")).toBeDefined(); expect(view.getByText(readyDesign().reply)).toBeDefined();
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1);
});

it("generates from the original creation canvas, prevents a double submit and automatically displays the result without navigation", async () => {
  const h = setup(), onComplete = vi.fn(), onDisplay = vi.fn();
  const view = render(creation(onComplete, onDisplay)); await flush();
  expect(writes()).toHaveLength(0); expect(view.getByTestId("create-hero")).toBeDefined();
  expect(view.queryByText(copy.title.creative)).toBeNull();
  enterPrompt(view); const generate = view.getByRole("button", { name: canvasCopy.generate });
  fireEvent.click(generate); fireEvent.click(generate); await flush();
  expect(h.tasks.size).toBe(1); expect(writes().filter(call => call[0].endsWith("/generate"))).toHaveLength(1);
  expect(view.queryByText(canvasCopy.queued)).toBeNull(); expect(view.getByTestId("canvas-generation-spinner")).toBeDefined(); expect(view.getByText("极简灰色夹克")).toBeDefined(); expect(view.getByTestId("create-hero")).toBeDefined();
  await finishCreative(h);
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect(view.queryByRole("button", { name: copy.confirm })).toBeNull();
  expect(view.queryByRole("button", { name: new RegExp(copy.preview) })).toBeNull();
  expect(onComplete).not.toHaveBeenCalled(); expect(onDisplay).not.toHaveBeenCalled();
  act(() => emitKeyboard(true));
  expect(view.queryByText(canvasCopy.completed)).toBeNull();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "收起键盘，返回创作" }));
  expect(view.queryByText(canvasCopy.completed)).toBeNull(); expect(view.queryByTestId("canvas-generation-spinner")).toBeNull();
  const before = writes().length; view.unmount();
  const restored = render(creation()); await flush();
  expect(restored.getByAltText(canvasCopy.design)).toBeDefined(); expect(writes()).toHaveLength(before);
});

it("keeps observing a work awaiting review and displays its approved result without another submission", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  const id = [...h.tasks.keys()][0]!;
  h.tasks.set(id, { ...h.tasks.get(id)!, state: "needs_review" });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.queryByText(canvasCopy.needs_review)).toBeNull(); expect(view.getByTestId("canvas-generation-spinner")).toBeDefined();
  const before = writes().length;
  h.complete(id); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); }); await flush();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect(writes()).toHaveLength(before);
});

it("restores the design in studio and one Generate click confirms, saves and queues display, then shows both outputs in place", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  const creativeId = await finishCreative(h), before = writes().length;
  view.rerender(<StudioScreen {...studioProps} />); await flush();
  expect(view.getByTestId("studio-hero")).toBeDefined(); expect(writes()).toHaveLength(before);
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  expect(view.getByRole("button", { name: "系统模特 A" })).toBeDefined();
  fireEvent.change(view.getByLabelText(canvasCopy.scene), { target: { value: "自然光摄影棚" } });
  fireEvent.click(view.getByRole("button", { name: "应用并返回预览" }));
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  const confirms = writes().filter(call => call[0].endsWith("/confirm")); expect(confirms).toHaveLength(1);
  expect(confirms[0]![0]).toContain(creativeId);
  const display = [...h.drafts.values()].find(draft => draft.command.agent === "display")!;
  expect(display.command.body.input).toMatchObject({ modelId: uuid(50), selection: { outputs: ["model_display", "scene"], scene: "自然光摄影棚", confirmationId: uuid(60) } });
  expect(h.tasks.size).toBe(2);
  const hero = within(view.getByTestId("studio-hero"));
  expect(hero.getByAltText(canvasCopy.model)).toBeDefined();
  expect(hero.getByRole("button", { name: "分享当前预览" })).toBeDefined();
  expect(hero.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(hero.getByTestId("canvas-generation-spinner")).toBeDefined();
  for (const name of [canvasCopy.source, canvasCopy.favorites, canvasCopy.cart]) expect(view.getByRole("tab", { name })).toBeDefined();
  expect(view.container.querySelector('[data-columns="2"]')).not.toBeNull();
  expect(view.queryByText(canvasCopy.price(2))).toBeNull();
  expect(view.queryByText(canvasCopy.queued)).toBeNull();
  h.complete(display.command.body.idempotencyKey);
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.sceneResult })); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  const total = writes().length; view.unmount(); const restored = render(<StudioScreen {...studioProps} />); await flush();
  expect(restored.getByAltText(canvasCopy.result)).toBeDefined(); expect(writes()).toHaveLength(total);
});

it.each(["save", "submit"])("recovers a lost %s receipt through the designer session without replaying it after remount", async lost => {
  const h = setup(); h.controls.loseSave = lost === "save"; h.controls.loseSubmit = lost === "submit";
  const view = render(creation()); await flush(); enterPrompt(view);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  const saved = writes().at(-1)!, count = writes().length;
  view.unmount(); const restored = render(creation()); await flush(); expect(writes()).toHaveLength(count);
  if (lost === "save") {
    expect(h.tasks.size).toBe(0);
    fireEvent.click(restored.getByRole("button", { name: canvasCopy.generate })); await flush();
    expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1);
  } else expect([...h.tasks.keys()][0]).toBe(saved[1].idempotencyKey);
  expect(h.tasks.size).toBe(1);
});

it("clears private pixels on background and account replacement; late image receipts cannot reappear", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush(); await finishCreative(h);
  expect(view.getByAltText(canvasCopy.design)).toBeDefined(); const count = writes().length;
  act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(callback => callback("background")); }); await flush();
  expect(view.queryByAltText(canvasCopy.design)).toBeNull();
  act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(callback => callback("active")); }); await flush();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined(); expect(writes()).toHaveLength(count);
  let release!: () => void; h.controls.imageDelay = new Promise<void>(resolve => { release = resolve; });
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); }); await flush();
  expect(view.queryByAltText(canvasCopy.design)).toBeNull();
  h.tasks.clear(); h.drafts.clear(); harness.binding = "synthetic-session-account-B"; harness.accountId = uuid(2);
  view.rerender(creation()); await flush(); release(); await flush();
  expect(view.queryByAltText(canvasCopy.design)).toBeNull(); expect(writes()).toHaveLength(count);
});

it.each(["save", "submit"])("does not replace a new design intent with an older completed work after a lost %s receipt", async lost => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view, "第一件设计");
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush(); await finishCreative(h);
  h.controls.loseSave = lost === "save"; h.controls.loseSubmit = lost === "submit";
  enterPrompt(view, "第二件设计"); fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  const original = writes().at(-1)!, count = writes().length;
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(writes()).toHaveLength(count);
  if (lost === "save") { fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush(); }
  else expect([...h.tasks.keys()][1]).toBe(original[1].idempotencyKey);
  expect(h.tasks.size).toBe(2);
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(2);
});


it("recovers a rejected private-image read without submitting or charging another generation", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  h.controls.imageFailure = true; await finishCreative(h);
  expect(view.getByText(canvasCopy.imageError)).toBeDefined();
  expect(view.queryByAltText(canvasCopy.design)).toBeNull();
  expect(view.getByRole("button", { name: "切换模板" })).toBeDefined();
  const count = writes().length;
  h.controls.imageFailure = false;
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect(view.queryByText(canvasCopy.imageError)).toBeNull(); expect(writes()).toHaveLength(count);
  fireEvent.error(view.getByAltText(canvasCopy.design));
  expect(view.getByText(canvasCopy.imageError)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined(); expect(writes()).toHaveLength(count);
});

it("stops waiting for an upstream failure held in review and never automatically retries the paid command", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  const id = [...h.tasks.keys()][0]!;
  h.tasks.set(id, { ...h.tasks.get(id)!, state: "needs_review", reason: "AI_AGENT_UPSTREAM_FAILED", canCancel: false });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByText(canvasCopy.failureHeld)).toBeDefined();
  expect(view.queryByTestId("canvas-generation-spinner")).toBeNull();
  expect(view.queryByTestId("composer-generation-spinner")).toBeNull();
  const reads = harness.request.mock.calls.length, count = writes().length;
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(harness.request.mock.calls).toHaveLength(reads); expect(writes()).toHaveLength(count);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  expect(writes()).toHaveLength(count);
  // Authoritative resolution releases the hold; only a fresh user action may generate again.
  const held = h.tasks.get(id)!;
  h.tasks.set(id, { ...held, state: "failed", billing: { ...held.billing, state: "released" } });
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(writes()).toHaveLength(count);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.generate })); await flush();
  expect(h.tasks.size).toBe(2);
});

it("restores the studio cart with server product data and opens its real product detail", async () => {
  setup(); const onOpenProduct = vi.fn();
  const timestamp = new Date().toISOString();
  harness.commerceRequest.mockResolvedValue({ cart_version: "1", item_limit: 50, items: [{ id: uuid(90), product_id: uuid(91), variant_id: null, quantity: 1, customization: {}, created_at: timestamp, updated_at: timestamp,
    products: { id: uuid(91), name: "账号购物车商品", cover_url: null, base_price: 680, currency: "CNY", price_version: "1" } }] });
  const view = render(<StudioScreen {...studioProps} onOpenProduct={onOpenProduct} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.cart }));
  expect(harness.commerceRequest).toHaveBeenCalledWith("/api/cart", expect.objectContaining({ auth: "required" }));
  fireEvent.click(view.getByRole("button", { name: `${canvasCopy.openProduct}：账号购物车商品` }));
  expect(onOpenProduct).toHaveBeenCalledWith(uuid(91)); expect(writes()).toHaveLength(0);
});
