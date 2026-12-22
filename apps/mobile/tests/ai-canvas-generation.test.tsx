vi.mock("../src/platform/media/materials/albumPicker", () => ({ pickAlbumFile: vi.fn(async () => null) }));
vi.mock("../src/platform/network/materialFileUpload", () => ({ uploadMaterialFile: vi.fn() }));
vi.mock("../src/features/create/useCreateViews", () => ({ useCreateViews: (template: { image: unknown }) => ({ count: 1, index: 0, source: template.image, loading: false, error: false, select: vi.fn(), retry: vi.fn() }) }));
const productSummary = vi.hoisted(() => ({ value: {} as { name?: string; priceMinor?: number; priceKind?: "from" | "exact" } }));
vi.mock("../src/features/studio/useStudioWorkProduct.ts", () => ({ useStudioWorkProduct: () => productSummary.value }));
import { studioDraftCopy } from "../src/shared/messages/studioDrafts";
import { studioProductCopy } from "../src/shared/messages/studioProducts";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { AppState, nativeEvents, emitKeyboard, alertCalls } from "./native-test-boundary";
import { agentWorkspaceCopy as copy } from "../src/shared/messages/agentWorkspace";
import type { AgentDraft, AgentTask, CreateCommand, DisplaySource, TryOnSource, TryOnSourceItem } from "../src/shared/ai/agentClient";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient";
import type { DesignerSession, DesignerTemplate, DesignerTurnInput, DesignerGenerateInput } from "../src/shared/ai/designerClient/types";
import { designerSession, designerTask, readyDesign } from "./designer-fixtures";

vi.hoisted(() => { Object.assign(globalThis, { require: () => 1 }); });
vi.mock("../src/features/create/useShopTemplates", async () => { const { testShopCatalog } = await import("./shop-template-fixtures"); return { useShopTemplates: () => testShopCatalog }; });
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => false }));
vi.mock("react-native", async importOriginal => ({ ...await importOriginal<Record<string, unknown>>(),
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <div role="dialog">{children}</div> : null,
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
  Pressable: ({ children, accessibilityLabel, accessibilityRole, accessibilityState, disabled, onPress, onLongPress, onAccessibilityAction, accessibilityActions }: { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; accessibilityState?: { selected?: boolean; checked?: boolean; busy?: boolean }; disabled?: boolean; onPress?: () => void; onLongPress?: () => void; accessibilityActions?: readonly { name: string; label?: string }[]; onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void }) => <button aria-label={accessibilityLabel} role={accessibilityRole} aria-selected={accessibilityState?.selected} aria-checked={accessibilityState?.checked} aria-busy={accessibilityState?.busy} disabled={disabled} onClick={onPress} onContextMenu={event => { event.preventDefault(); if (!disabled) onLongPress?.(); }} onKeyDown={event => { if (event.key === "ContextMenu" && !disabled) onAccessibilityAction?.({ nativeEvent: { actionName: accessibilityActions?.[0]?.name ?? "manageWork" } }); }}>{children}</button>,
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
import { RetainedEntry } from "../src/platform/navigation/RetainedEntry";
import { savedWorkCopy as removalCopy } from "../src/shared/messages/savedWork";
import { aiCanvasCopy as canvasCopy } from "../src/shared/messages/aiCanvas";

const uuid = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const garment = (source: TryOnSource, n: number, title: string, slot: TryOnSourceItem["slot"] = "top"): TryOnSourceItem => ({
  source, id: uuid(n), garmentKey: uuid(n + 1000), productId: uuid(n + 2000), variantId: null, title, slot,
  contentPath: `/api/ai/try-on/sources/${source}/${uuid(n)}/content`, unavailableReason: null,
});
const terms = { creative: { priceVersion: "creative-v1", credits: 1, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const },
  display: { priceVersion: "display-v1", credits: 2, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const } };
// Preset scenes now open custom text explicitly; exercise the real picker interaction.
function sceneInput(view: ReturnType<typeof render>) {
  if (!view.queryByLabelText(canvasCopy.scene)) fireEvent.click(view.getByRole("button", { name: "自定义场景" }));
  return view.getByLabelText(canvasCopy.scene);
}
const flush = async () => { await act(async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); }); };
function setup() {
  const tasks = new Map<string, AgentTask>(), drafts = new Map<string, AgentDraft>();
  const displaySources = new Map<string, DisplaySource>();
  const sessions = new Map<string, DesignerSession>();
  const workspaceDrafts = new Map<string, { text: string; attributes: Record<string, string>; revision: number; pendingTurnId: string | null; updatedAt: string }>();
  const confirmed = new Set<string>(), savedWorks = new Set<string>();
  const sources: Record<TryOnSource, TryOnSourceItem[]> = { work: [], favorite: [], cart: [] };
  const nonGarmentWorks = new Set<string>();
  const profiles = new Map<string, { subject: "person" | "vehicle" | "unknown"; placement: "hand" | "vehicle_body" | "unknown" }>();
  const controls = { deleteDelay: null as Promise<void> | null, loseDelete: false, rejectDelete: false, staleWorkRead: false, loseSave: false, loseSubmit: false, rejectSubmit: "", rejectKind: "server", rejectStatus: 409,
    imageDelay: null as Promise<void> | null, imageFailure: false, sourceDelay: null as Promise<void> | null, profileFailure: false, profileDelay: null as Promise<void> | null };
  const image = { dataUri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/mF8AAAAASUVORK5CYII=", expiresAt: new Date(Date.now() + 2000).toISOString() };
  harness.commerceRequest.mockResolvedValue({ items: [], cart_version: "1", item_limit: 50 });
  const models = [{ id: uuid(50), title: "系统模特 A", contentPath: `/api/ai/system-models/${uuid(50)}/content` }];
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    options.assertSessionBinding?.();
    expect(options.expectedSessionBinding).toBe(harness.binding);
    const result = (data: unknown, status = 200) => ({ data: structuredClone(data), status });
    if (path === "/api/ai/wearable/capability") throw Object.assign(Error("old server"), { status: 404 });
    if (path === "/api/ai/vehicle-product/capability") throw Object.assign(Error("old server"), { status: 404 });
    if (options.method === "DELETE" && path.startsWith("/api/ai/private-results/")) {
      const id = path.split("/").at(-1)!;
      if (controls.deleteDelay) await controls.deleteDelay;
      if (controls.rejectDelete) throw Error("synthetic deletion unavailable");
      if (!controls.staleWorkRead) {
        savedWorks.delete(id);
        sources.work = sources.work.filter(item => item.id !== id);
      }
      if (controls.loseDelete) { controls.loseDelete = false; throw Error("synthetic lost deletion receipt"); }
      return result(undefined, 204);
    }
    if (path.startsWith("/api/ai/designer/sessions")) {
      const owned = [...sessions.entries()].filter(([key]) => key.startsWith(`${harness.accountId}:`)).map(([, value]) => value);
      if (path.endsWith("/credits")) return result({ availableCredits: 99 });
      if (path.endsWith("/drafts")) return result({ items: owned.filter(s => !confirmed.has(s.id) && (s.messages.length || workspaceDrafts.has(`${harness.accountId}:${s.id}`))).map(s => ({ sessionId: s.id, template: s.template, coverUrl: null,
        summary: workspaceDrafts.get(`${harness.accountId}:${s.id}`)?.text || s.messages.filter(m => m.role === "user").at(-1)?.content || "", updatedAt: s.updatedAt })), nextCursor: null });
      if (path.endsWith("/draft")) {
        const id = path.split("/")[5]!, key = `${harness.accountId}:${id}`;
        if (options.method === "POST") {
          const body = options.body as { text: string; attributes: Record<string, string>; expectedRevision: number; pendingTurnId?: string | null };
          workspaceDrafts.set(key, { text: body.text, attributes: body.attributes, revision: body.expectedRevision + 1, pendingTurnId: body.pendingTurnId ?? null, updatedAt: new Date().toISOString() });
        }
        const draft = workspaceDrafts.get(key), admitted = sessions.get(key)?.messages.find(m => m.id === draft?.pendingTurnId);
        return result({ item: draft ? { ...draft, sessionId: id, ...(admitted ? { pendingTurnId: null, text: draft.text.trim() === admitted.content.trim() ? "" : draft.text } : {}) } : null });
      }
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
      const query = new URL(path, "https://synthetic.invalid").searchParams, project = query.get("projectId");
      return result({ items: [...tasks.values()].filter(task => task.projectId !== uuid(999) && (!project || task.projectId === project) && (query.get("creative") !== "confirmed" || task.agent !== "creative" || savedWorks.has(task.id))).reverse(), nextAfter: null });
    }
    if (path === "/api/ai/system-models") return result({ models, nextAfter: null });
    if (path === "/api/ai/display-vehicles") return result({items:[{id:uuid(1700),sha256:"b".repeat(64),revision:"v1",title:"纯电轿跑",contentPath:"/api/ai/display-vehicles/platform-v1/content"}]});
    if (path === `/api/ai/display-vehicles/${uuid(1701)}`) return result({id:uuid(1701),sha256:"c".repeat(64),revision:"c".repeat(64)});
    const url = new URL(path, "https://synthetic.invalid");
    const profilePath = /^\/api\/ai\/try-on\/display-profile\/work\/([^/]+)$/u.exec(url.pathname);
    if (profilePath) {
      if (controls.profileDelay) await controls.profileDelay;
      if (controls.profileFailure) throw Error("synthetic recommendation read failure");
      const id = profilePath[1]!, value = profiles.get(id) ?? { subject: "person", placement: "hand" };
      return result({ version: 1, source: "work", id, ...value, selectionRoute: "single_work", garmentSlot: null });
    }
    if (url.pathname === "/api/ai/agent-tasks" && url.searchParams.has("projectId")) {
      return result({ items: [...tasks.values()].filter(task => task.projectId === url.searchParams.get("projectId")) });
    }
    const sourcePath = /^\/api\/ai\/try-on\/sources\/(work|favorite|cart)\/([^/]+)$/u.exec(url.pathname);
    if (url.pathname === "/api/ai/try-on/sources" || sourcePath) {
      const source = (sourcePath?.[1] ?? url.searchParams.get("source")) as TryOnSource;
      const items = [...sources[source], ...(source === "work" ? [...tasks.values()].filter(task => task.agent === "creative" && task.state === "completed" && savedWorks.has(task.id)).map(task => ({
        ...garment("work", 100, canvasCopy.design), id: task.id, garmentKey: task.id, contentPath: `/api/ai/try-on/sources/work/${task.id}/content`,
        ...(nonGarmentWorks.has(task.id) ? { slot: null, contentPath: null, unavailableReason: "AI_TRY_ON_SLOT_UNAVAILABLE" } : {}),
      })) : [])];
      if (!sourcePath) return result({ items: items.sort((a, b) => a.id.localeCompare(b.id)), nextAfter: null });
      const item = items.find(item => item.id === sourcePath[2]);
      if (!item) throw Object.assign(Error("unavailable"), { code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
      if (item.unavailableReason) throw Object.assign(Error("unavailable"), { code: item.unavailableReason });
      return result(item);
    }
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
      if (controls.rejectSubmit) throw Object.assign(Error("submission rejected"), { code: controls.rejectSubmit, kind: controls.rejectKind, status: controls.rejectStatus });
      const id = path.split("/").at(-2)!, command = drafts.get(id)!.command, prior = tasks.get(id);
      const task: AgentTask = { id, agent: command.agent, projectId: command.body.input.projectId, state: "queued", canCancel: true,
        dispatchExpiresAt: new Date(Date.now() + 300000).toISOString(), reason: null, submissionState: null, taskVersion: null,
        updatedAt: new Date().toISOString(), assets: [], design: null, billing: { ...terms[command.agent], state: "reserved" } };
      // Task billing has a deliberately narrower public shape than quote terms.
      const billing = { priceVersion: command.terms.priceVersion, credits: command.terms.credits, undeliveredPolicy: command.terms.undeliveredPolicy, state: "reserved" as const };
      tasks.set(id, prior ?? { ...task, billing, ...(command.agent === "display" && "mode" in command.body.input ? {
        tryOn: { modelId: command.body.input.modelId, items: command.body.input.items, scene: command.body.input.scene },
      } : {}) });
      if (controls.loseSubmit) { controls.loseSubmit = false; throw Error("lost task receipt"); }
      return result({ item: tasks.get(id), replayed: !!prior }, 202);
    }
    if (path.endsWith("/display-source")) {
      if (controls.sourceDelay) await controls.sourceDelay;
      const id = path.split("/").at(-2)!, command = drafts.get(id)?.command;
      const input = command?.agent === "display" && !("mode" in command.body.input) ? command.body.input : null;
      const work = input ? [...tasks.values()].find(task => task.agent === "creative" && task.projectId === input.projectId && task.design?.taskId === input.selection.sourceTaskId) : null;
      const source = displaySources.get(id) ?? (work && input ? { id, projectId: input.projectId, workId: work.id, design: work.design, modelId: input.modelId, scene: input.selection.scene, ...(input.vehicle?{vehicle:input.vehicle}:{}) } : null);
      if (!source) throw Object.assign(Error("missing display source"), { code: "AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE" });
      return result(source);
    }
    if (path.endsWith("/confirmation")) {
      const task = tasks.get(path.split("/").at(-2)!);
      if (!task) throw Object.assign(Error("missing task"), { code: "AI_AGENT_APP_TASK_NOT_FOUND" });
      if (!savedWorks.has(task.id)) throw Object.assign(Error("not saved"), { code: "AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE" });
      return result({ item: task, confirmationId: uuid(60) });
    }
    if (path.endsWith("/confirm")) { const task = tasks.get(path.split("/").at(-2)!); if (task) { confirmed.add(task.projectId); savedWorks.add(task.id); } return result({ confirmationId: uuid(60), replayed: false }); }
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
    const command = drafts.get(id)?.command;
    const outputs = command?.agent === "display" && !("mode" in command.body.input) ? command.body.input.selection.outputs : ["model_display"];
    const assets: AgentTask["assets"] = task.agent === "creative" ? [{ id, kind: "design", expiresAt: new Date(Date.now() + 300000).toISOString(), contentPath: `/api/ai/private-results/${id}/content` }]
      : outputs.map((kind, index) => ({ id: uuid(70 + index), kind: kind as "model_display" | "scene", expiresAt: new Date(Date.now() + 300000).toISOString(), contentPath: `/api/ai/display-results/${id}/assets/${uuid(70 + index)}/content` }));
    tasks.set(id, { ...task, state: "completed", canCancel: false, taskVersion: 3, billing: { ...task.billing, state: "charged" }, assets,
      design: task.agent === "creative" ? { taskId: uuid(80), taskVersion: 3, identitySha256: "a".repeat(64) } : null });
  }
  return { tasks, drafts, sessions, controls, complete, image, models, sources, nonGarmentWorks, displaySources, savedWorks, profiles };
}
const writes = () => harness.request.mock.calls.filter(call => call[1].method === "POST" && !call[0].endsWith("/draft"));

it("uses the first wearable selection and confirms the cost before generating a mixed detail", async () => {
  const h = setup(), fallback = harness.request.getMockImplementation()!, saved = new Map<string, { command: { body: { idempotencyKey: string; input: { projectId: string; mode: string; view: string; overallGenerationId: string | null } }; terms: typeof terms.display }; createdAt: string; expiresAt: string }>();
  let loseNextSubmit = false;
  const pieces = [
    { source: "favorite", id: uuid(2201), productKey: uuid(2301), productId: uuid(2201), variantId: null, title: "上衣", slot: "top",
      contentPath: `/api/ai/wearable/sources/favorite/${uuid(2201)}/content`, unavailableReason: null },
    { source: "favorite", id: uuid(2202), productKey: uuid(2302), productId: uuid(2202), variantId: null, title: "戒指", slot: "hand",
      contentPath: `/api/ai/wearable/sources/favorite/${uuid(2202)}/content`, unavailableReason: null },
  ];
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    const result = (data: unknown, status = 200) => ({ data: structuredClone(data), status });
    if (path === "/api/ai/wearable/capability") return result({ version: "wearable_display_v1", available: true });
    if (path.startsWith("/api/ai/wearable/sources?")) return result({ items: path.includes("source=favorite") ? pieces : [], nextAfter: null });
    const direct = /^\/api\/ai\/wearable\/sources\/favorite\/([^/]+)$/u.exec(path);
    if (direct) return result(pieces.find(piece => piece.id === direct[1]));
    const source = /^\/api\/ai\/wearable\/tasks\/([^/]+)\/source$/u.exec(path);
    if (source) {
      const command = saved.get(source[1]!)?.command;
      if (!command) throw Object.assign(Error("missing source"), { status: 404 });
      return result({ id: source[1], intent: command.body.input });
    }
    if (path === "/api/ai/wearable/drafts" && options.method === "POST") {
      const command = options.body as (typeof saved extends Map<string, infer V> ? V : never)["command"];
      const draft = { command, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 604800000).toISOString() };
      saved.set(command.body.idempotencyKey, draft); return result(draft);
    }
    if (path === "/api/ai/wearable/drafts" && options.method === "GET")
      return result({ items: [...saved.values()].filter(draft => !h.tasks.has(draft.command.body.idempotencyKey)).reverse(), nextAfter: null });
    const submit = /^\/api\/ai\/wearable\/drafts\/([^/]+)\/submit$/u.exec(path);
    if (submit) {
      const command = saved.get(submit[1]!)!.command, id = command.body.idempotencyKey;
      if (loseNextSubmit) { loseNextSubmit = false; throw Error("synthetic lost submit"); }
      const task: AgentTask = { id, agent: "display", projectId: command.body.input.projectId, state: "queued", canCancel: true,
        dispatchExpiresAt: new Date(Date.now() + 300000).toISOString(), reason: null, submissionState: null, taskVersion: null,
        updatedAt: new Date().toISOString(), assets: [], design: null,
        billing: { priceVersion: terms.display.priceVersion, credits: terms.display.credits, undeliveredPolicy: terms.display.undeliveredPolicy, state: "reserved" } };
      const prior = h.tasks.get(id); h.tasks.set(id, prior ?? task); return result({ item: h.tasks.get(id), replayed: !!prior }, 202);
    }
    return fallback(path, options);
  });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.favorites })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：上衣" }));
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：戒指" })); await flush();
  requestImage(view); await flush();
  const parent = [...saved.values()][0]!.command; expect(parent.body.input).toMatchObject({ view: "overall", overallGenerationId: null });
  h.complete(parent.body.idempotencyKey); h.image.expiresAt = new Date(Date.now() + 60000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByRole("tab", { name: "整体" })).toBeDefined();
  fireEvent.click(view.getByRole("tab", { name: "手部" }));
  expect(saved.size).toBe(1); expect(alertCalls).toHaveLength(1);
  act(() => alertCalls[0]!.at(-1)?.onPress?.()); await flush();
  const detail = [...saved.values()][1]!.command;
  expect(detail.body.input).toMatchObject({ view: "hand", overallGenerationId: parent.body.idempotencyKey, projectId: parent.body.input.projectId });
  h.complete(detail.body.idempotencyKey);
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  view.unmount();
  const restored = render(<StudioScreen {...studioProps} source={{ version: 1, accountId: harness.accountId, agent: "display",
    projectId: detail.body.input.projectId, id: detail.body.idempotencyKey }} />); await flush();
  expect(restored.getByRole("tab", { name: "手部" }).getAttribute("aria-selected")).toBe("true");
  expect(restored.getByAltText(canvasCopy.result)).toBeDefined();
  fireEvent.click(restored.getByRole("tab", { name: "整体" })); await flush();
  expect(restored.getByRole("tab", { name: "整体" }).getAttribute("aria-selected")).toBe("true");
  expect(saved.size).toBe(2);
  fireEvent.click(restored.getByRole("tab", { name: canvasCopy.favorites })); await flush();
  fireEvent.click(restored.getByRole("checkbox", { name: "选择展示：上衣" })); await flush();
  expect(restored.queryByAltText(canvasCopy.result)).toBeNull();
  loseNextSubmit = true; requestImage(restored); await flush();
  const single = [...saved.values()][2]!.command;
  expect(single.body.input).toMatchObject({ view: "hand", overallGenerationId: null });
  expect(h.tasks.has(single.body.idempotencyKey)).toBe(false);
  restored.unmount();
  const recovered = render(<StudioScreen {...studioProps} />); await flush();
  expect(recovered.getByRole("button", { name: canvasCopy.resume })).toBeDefined();
  fireEvent.click(recovered.getByRole("button", { name: canvasCopy.resume })); await flush();
  expect(h.tasks.has(single.body.idempotencyKey)).toBe(true); expect(saved.size).toBe(3);
  recovered.unmount();
  const reopened = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(reopened.getByRole("tab", { name: canvasCopy.favorites })); await flush();
  expect(reopened.getByRole("checkbox", { name: "选择展示：戒指" }).getAttribute("aria-checked")).toBe("true");
  expect(saved.size).toBe(3);
});

it("restores an older clothing display when the wearable capability is available", async () => {
  const h = setup(), top = garment("favorite", 2401, "旧搭配上衣"), display = uuid(2402), project = uuid(2403);
  h.sources.favorite.push(top);
  h.tasks.set(display, { ...designerTask(display, project), agent: "display", design: null,
    tryOn: { modelId: uuid(50), scene: canvasCopy.defaultScene, items: [{ source: top.source, id: top.id, slot: "top" }] } });
  h.complete(display); const fallback = harness.request.getMockImplementation()!;
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (path === "/api/ai/wearable/capability") return { data: { version: "wearable_display_v1", available: true }, status: 200 };
    if (path.startsWith("/api/ai/wearable/tasks/")) throw Object.assign(Error("legacy"), { status: 404 });
    if (path.startsWith("/api/ai/wearable/sources?")) return { data: { items: [], nextAfter: null }, status: 200 };
    return fallback(path, options);
  });
  const view = render(<StudioScreen {...studioProps} source={displayReference(h)} />); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it.each(["favorite", "cart"] as const)("uses the first %s vehicle product and generates on the default car", async source => {
  const h = setup(), productId = uuid(3001), cartId = uuid(3002), productKey = uuid(3003), selectedId = source === "favorite" ? productId : cartId;
  const row = { source, id: selectedId, garmentKey: productKey, productId, variantId: null, title: "车身改色膜", slot: null,
    contentPath: null, unavailableReason: "AI_VEHICLE_PRODUCT_READY" };
  h.sources[source].push(row);
  const fallback = harness.request.getMockImplementation()!;
  type TestVehicleCommand = { body: { idempotencyKey: string; input: { projectId: string } }; terms: typeof terms.display };
  let saved: { command: TestVehicleCommand; createdAt: string; expiresAt: string } | null = null;
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    const result = (data: unknown, status = 200) => ({ data: structuredClone(data), status });
    if (path === "/api/ai/vehicle-product/capability") return result({ version: "vehicle_catalog_film_v1", available: true });
    if (path === "/api/ai/vehicle-product/drafts" && options.method === "GET") return result({ items: saved && !h.tasks.has(saved.command.body.idempotencyKey) ? [saved] : [], nextAfter: null });
    if (path === "/api/ai/vehicle-product/drafts" && options.method === "POST") {
      saved = { command: options.body as TestVehicleCommand,
        createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() }; return result(saved);
    }
    if (path.startsWith("/api/ai/vehicle-product/drafts/") && path.endsWith("/submit")) {
      if (!saved) throw Error("missing draft");
      const task: AgentTask = { id: saved.command.body.idempotencyKey, agent: "display", projectId: saved.command.body.input.projectId,
        state: "queued", canCancel: true, dispatchExpiresAt: null, reason: null, submissionState: null, taskVersion: null,
        updatedAt: new Date().toISOString(), design: null, assets: [], billing: { credits: 2, priceVersion: "display-v1", state: "reserved", undeliveredPolicy: "release_undelivered_v1" } };
      h.tasks.set(task.id, task); return result({ item: task, replayed: false }, 202);
    }
    if (path === `/api/ai/vehicle-product/sources/${source}/${selectedId}`) return result({ source, id: selectedId, productKey, productId, variantId: null,
      title: "车身改色膜", contentPath: `/api/ai/vehicle-product/sources/${source}/${selectedId}/content` });
    return fallback(path, options);
  });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: source === "favorite" ? canvasCopy.favorites : canvasCopy.cart })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：车身改色膜" })); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：车身改色膜" }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(view.getByRole("button", { name: "切换展示车辆" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "切换展示车辆" })); await flush();
  expect(view.queryByText("作品原车")).toBeNull();
  expect(view.getByText("平台轿跑")).toBeDefined();
  if (source === "cart") {
    const picker = await import("../src/platform/media/materials/albumPicker");
    vi.mocked(picker.pickAlbumFile).mockResolvedValueOnce({ uri: "file://car.png", name: "car.png", contentType: "image/png", byteLength: 300, md5: "d".repeat(32) });
    const preview = { id: uuid(1701), name: "car.png", contentType: "image/png", byteLength: 300,
      previewUrl: "https://synthetic.invalid/api/ai/materials/preview?token=" + "a".repeat(43),
      previewExpiresAt: new Date(Date.now() + 300000).toISOString(), publicUrl: `https://synthetic.invalid/api/ai/materials/${uuid(1701)}/public` };
    harness.commerceRequest.mockImplementation(async (path: string) => path === "/api/ai/materials/uploads" ? { id: uuid(1701), state: "ready", material: preview } : { items: [], cart_version: "1", item_limit: 50 });
    fireEvent.click(view.getByRole("button", { name: "上传我的车辆" })); await flush();
  }
  fireEvent.click(view.getByRole("button", { name: "关闭" })); await flush();
  requestImage(view); await flush();
  expect(saved).not.toBeNull();
  expect((saved as unknown as { command: { body: { input: unknown } } }).command.body.input).toMatchObject({ mode: "vehicle_product_v1",
    item: { source, id: selectedId }, vehicle: source === "favorite" ? { id: uuid(1700), sha256: "b".repeat(64), revision: "v1" }
      : { id: uuid(1701), sha256: "c".repeat(64), revision: "c".repeat(64) } });
});

it("keeps the first clothing selection until the vehicle replacement is explicitly confirmed", async () => {
  const h = setup(), top = garment("work", 3101, "原上衣"), productId = uuid(3102), productKey = uuid(3103);
  h.sources.work.push(top); h.sources.favorite.push({ source: "favorite", id: productId, garmentKey: productKey, productId, variantId: null,
    title: "车身贴膜", slot: null, contentPath: null, unavailableReason: "AI_VEHICLE_PRODUCT_READY" });
  const fallback = harness.request.getMockImplementation()!;
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (path === "/api/ai/vehicle-product/capability") return { data: { version: "vehicle_catalog_film_v1", available: true }, status: 200 };
    if (path === "/api/ai/vehicle-product/drafts") return { data: { items: [], nextAfter: null }, status: 200 };
    if (path === `/api/ai/vehicle-product/sources/favorite/${productId}`) return { data: { source: "favorite", id: productId, productKey,
      productId, variantId: null, title: "车身贴膜", contentPath: `/api/ai/vehicle-product/sources/favorite/${productId}/content` }, status: 200 };
    return fallback(path, options);
  });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：原上衣" })); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.favorites })); await flush();
  const film = view.getByRole("checkbox", { name: "选择展示：车身贴膜" });
  fireEvent.click(film); await flush();
  expect(alertCalls).toHaveLength(0);
  expect(film.getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "切换展示车辆" })).toBeDefined();
  expect(view.getByRole("button", { name: canvasCopy.undo })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: canvasCopy.undo })); await flush();
  expect(film.getAttribute("aria-checked")).toBe("false");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  fireEvent.click(film); await flush();
  expect(film.getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "切换展示车辆" })).toBeDefined();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.source })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：原上衣" })); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：原上衣" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: canvasCopy.undo })); await flush();
  expect(view.getByRole("button", { name: "切换展示车辆" })).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("recognizes vehicle products when the jewelry and clothing catalog is active", async () => {
  const h = setup(), productId = uuid(3201), productKey = uuid(3202), fallback = harness.request.getMockImplementation()!;
  const item = { source: "favorite", id: productId, productKey, productId, variantId: null, title: "车身贴膜",
    slot: null, contentPath: null, unavailableReason: "AI_VEHICLE_PRODUCT_READY" };
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (path === "/api/ai/vehicle-product/capability") return { data: { version: "vehicle_catalog_film_v1", available: true }, status: 200 };
    if (path === "/api/ai/wearable/capability") return { data: { version: "wearable_display_v1", available: true }, status: 200 };
    if (path.startsWith("/api/ai/wearable/sources?")) return { data: { items: path.includes("source=favorite") ? [item] : [], nextAfter: null }, status: 200 };
    if (path === "/api/ai/wearable/drafts" || path === "/api/ai/vehicle-product/drafts") return { data: { items: [], nextAfter: null }, status: 200 };
    if (path === `/api/ai/vehicle-product/sources/favorite/${productId}`) return { data: { source: "favorite", id: productId, productKey,
      productId, variantId: null, title: item.title, contentPath: `/api/ai/vehicle-product/sources/favorite/${productId}/content` }, status: 200 };
    return fallback(path, options);
  });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.favorites })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：车身贴膜" })); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：车身贴膜" }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "切换展示车辆" })).toBeDefined();
  expect(writes()).toHaveLength(0); expect(h.tasks.size).toBe(0);
});

it.each(["available", "unavailable"] as const)("restores a vehicle product result when model capability is %s", async availability => {
  const h = setup(), productId = uuid(3301), productKey = uuid(3302), display = uuid(3303), project = uuid(3304);
  h.sources.favorite.push({ source: "favorite", id: productId, garmentKey: productKey, productId, variantId: null, title: "车身贴膜",
    slot: null, contentPath: null, unavailableReason: "AI_VEHICLE_PRODUCT_READY" });
  const intent = { mode: "vehicle_product_v1", projectId: project, item: { source: "favorite", id: productId },
    vehicle: { id: uuid(1700), sha256: "b".repeat(64), revision: "v1" }, scene: canvasCopy.defaultScene };
  h.tasks.set(display, { ...designerTask(display, project), agent: "display", design: null,
    state: "completed", canCancel: false, taskVersion: 3, billing: { credits: 2, priceVersion: "display-v1", state: "charged", undeliveredPolicy: "release_undelivered_v1" },
    assets: [{ id: uuid(3305), kind: "scene", expiresAt: new Date(Date.now() + 300000).toISOString(), contentPath: `/api/ai/display-results/${display}/assets/${uuid(3305)}/content` }] });
  const fallback = harness.request.getMockImplementation()!;
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (path === "/api/ai/vehicle-product/capability") {
      if (availability === "unavailable") throw Object.assign(Error("temporarily unavailable"), { kind: "server", status: 503 });
      return { data: { version: "vehicle_catalog_film_v1", available: true }, status: 200 };
    }
    if (path === `/api/ai/vehicle-product/tasks/${display}/source`) return { data: { id: display, intent }, status: 200 };
    if (path === `/api/ai/vehicle-product/sources/favorite/${productId}`) return { data: { source: "favorite", id: productId, productKey,
      productId, variantId: null, title: "车身贴膜", contentPath: `/api/ai/vehicle-product/sources/favorite/${productId}/content` }, status: 200 };
    return fallback(path, options);
  });
  const view = render(<StudioScreen {...studioProps} source={{ version: 1, accountId: harness.accountId, agent: "display", id: display, projectId: project }} />);
  await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  expect(view.getByRole("button", { name: "切换展示车辆" })).toBeDefined();
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  if (availability === "unavailable") expect((view.getByRole("button", { name: canvasCopy.generate }) as HTMLButtonElement).disabled).toBe(true);
  expect(writes()).toHaveLength(0);
});

it("opens a directly selected jewelry work as a single wearable product", async () => {
  const h = setup(), work = uuid(2501), project = uuid(2502);
  h.tasks.set(work, designerTask(work, project)); h.complete(work); h.savedWorks.add(work);
  const ring = { source: "work", id: work, productKey: uuid(2503), productId: null, variantId: null, title: "我的戒指", slot: "hand",
    contentPath: `/api/ai/wearable/sources/work/${work}/content`, unavailableReason: null };
  const fallback = harness.request.getMockImplementation()!;
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (path === "/api/ai/wearable/capability") return { data: { version: "wearable_display_v1", available: true }, status: 200 };
    if (path.startsWith("/api/ai/wearable/sources?")) return { data: { items: path.includes("source=work") ? [ring] : [], nextAfter: null }, status: 200 };
    if (path === `/api/ai/wearable/sources/work/${work}`) return { data: ring, status: 200 };
    return fallback(path, options);
  });
  const view = render(<StudioScreen {...studioProps} source={{ version: 1, accountId: harness.accountId, projectId: project, agent: "creative", id: work }} />); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：我的戒指" }).getAttribute("aria-checked")).toBe("true");
  expect(view.queryByText(canvasCopy.slotUnavailable)).toBeNull(); expect(writes()).toHaveLength(0);
});

it("keeps an owned car-wrap work on its vehicle path when wearable support is enabled", async () => {
  const h = setup(), work = uuid(2601), project = uuid(2602);
  h.tasks.set(work, designerTask(work, project)); h.complete(work); h.savedWorks.add(work); h.nonGarmentWorks.add(work);
  h.profiles.set(work, { subject: "vehicle", placement: "vehicle_body" });
  const fallback = harness.request.getMockImplementation()!;
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (path === "/api/ai/wearable/capability") return { data: { version: "wearable_display_v1", available: true }, status: 200 };
    if (path === `/api/ai/wearable/sources/work/${work}`) throw Object.assign(Error("not wearable"), { code: "AI_TRY_ON_SLOT_UNAVAILABLE", status: 409 });
    if (path.startsWith("/api/ai/wearable/sources?")) return { data: { items: [], nextAfter: null }, status: 200 };
    return fallback(path, options);
  });
  const view = render(<StudioScreen {...studioProps} source={{ version: 1, accountId: harness.accountId, projectId: project, agent: "creative", id: work }} />); await flush();
  expect(view.getByRole("button", { name: "切换展示车辆" })).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("does not cover a delivered outfit with a hidden model preview error, but restores that error when the model is visible", async () => {
  const h = setup(); h.sources.work.push(garment("work", 1201, "第一件上衣"), garment("work", 1202, "第二件上衣"));
  const handler = harness.request.getMockImplementation()!;
  let failModel = true;
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (failModel && path === h.models[0]!.contentPath) throw Object.assign(Error("model image unavailable"), { kind: "network" });
    return handler(path, options);
  });
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  expect(view.getByText(canvasCopy.imageError)).toBeDefined();
  requestImage(view); await flush();
  const id = [...h.tasks.keys()][0]!; h.complete(id);
  h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  expect(view.queryByText(canvasCopy.imageError)).toBeNull();
  const count = writes().length;
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：第一件上衣` })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：第二件上衣` })); await flush();
  expect(view.queryByAltText(canvasCopy.result)).toBeNull();
  expect(view.getByText(canvasCopy.imageError)).toBeDefined();
  failModel = false;
  const readStart = harness.request.mock.calls.length;
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(view.getByAltText(canvasCopy.model)).toBeDefined();
  expect(view.queryByText(canvasCopy.imageError)).toBeNull();
  expect(harness.request.mock.calls.slice(readStart).map(call => call[0])).toEqual([h.models[0]!.contentPath]);
  expect(writes()).toHaveLength(count);
});

it("restores the exact single-work source, person and scene when explicitly opening a saved display instead of the newest work/default model", async () => {
  const h = setup(), work = uuid(1151), newer = uuid(1152), display = uuid(1153), model = uuid(1154);
  h.tasks.set(work, designerTask(work, uuid(1160))); h.complete(work); h.savedWorks.add(work); h.nonGarmentWorks.add(work);
  h.tasks.set(newer, designerTask(newer, uuid(1161))); h.complete(newer); h.savedWorks.add(newer); h.nonGarmentWorks.add(newer);
  h.tasks.set(newer, { ...h.tasks.get(newer)!, design: { taskId: uuid(1162), taskVersion: 3, identitySha256: "b".repeat(64) } });
  h.models.push({ id: model, title: "原来选中的模特", contentPath: `/api/ai/system-models/${model}/content` });
  h.tasks.set(display, { ...designerTask(display, uuid(1160)), agent: "display", design: null }); h.complete(display);
  h.displaySources.set(display, { id: display, projectId: uuid(1160), workId: work, design: h.tasks.get(work)!.design!, modelId: model, scene: "自然光窗边" });
  const view = render(<StudioScreen {...studioProps} source={displayReference(h)} />); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  expect(writes()).toHaveLength(0);
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  expect(sceneInput(view)).toHaveProperty("value", "自然光窗边");
  expect(view.getByRole("button", { name: "原来选中的模特" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: "应用并返回预览" }));
  requestImage(view); await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({ projectId: uuid(1160), modelId: model,
    selection: { sourceTaskId: h.tasks.get(work)!.design!.taskId, scene: "自然光窗边" } });
});

it("does not display an unbound historical image or generate a replacement when source recovery fails", async () => {
  const h = setup(), work = uuid(1171), display = uuid(1172);
  h.tasks.set(work, designerTask(work, work)); h.complete(work); h.savedWorks.add(work); h.nonGarmentWorks.add(work);
  h.tasks.set(display, { ...designerTask(display, work), agent: "display", design: null }); h.complete(display);
  const view = render(<StudioScreen {...studioProps} source={displayReference(h)} />); await flush();
  expect(view.queryByAltText(canvasCopy.result)).toBeNull();
  expect(view.getByText(copy.error.sourceUnavailable)).toBeDefined();
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0);
  h.displaySources.set(display, { id: display, projectId: work, workId: work, design: h.tasks.get(work)!.design!, modelId: uuid(50), scene: canvasCopy.defaultScene });
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined(); expect(writes()).toHaveLength(0);
});

it("keeps a new scene choice when the historical source read finishes late", async () => {
  const h = setup(), work = uuid(1181), display = uuid(1182);
  h.tasks.set(work, designerTask(work, work)); h.complete(work); h.savedWorks.add(work); h.nonGarmentWorks.add(work);
  h.tasks.set(display, { ...designerTask(display, work), agent: "display", design: null }); h.complete(display);
  h.displaySources.set(display, { id: display, projectId: work, workId: work, design: h.tasks.get(work)!.design!, modelId: uuid(50), scene: "旧场景" });
  let release!: () => void;
  h.controls.sourceDelay = new Promise<void>(resolve => { release = resolve; });
  const view = render(<StudioScreen {...studioProps} source={displayReference(h)} />); await flush();
  requestImage(view); await flush(); expect(writes()).toHaveLength(0);
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.change(sceneInput(view), { target: { value: "用户刚刚修改的新场景" } });
  await act(async () => { release(); }); await flush();
  expect(sceneInput(view)).toHaveProperty("value", "用户刚刚修改的新场景");
  expect(view.queryByAltText(canvasCopy.result)).toBeNull(); expect(writes()).toHaveLength(0);
});

it.each(["catalog", "direct", "outside-history"])("displays a non-garment work from %s and submits its real design with the selected model", async entry => {
  const h = setup(), id = uuid(951), projectId = entry === "outside-history" ? uuid(999) : uuid(952);
  h.tasks.set(id, designerTask(id, projectId)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  const source = entry === "direct" ? { version: 1 as const, accountId: harness.accountId, projectId, agent: "creative" as const, id } : undefined;
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  if (!source) await selectFirstStudioWork(view);
  expect(view.queryByText(canvasCopy.slotUnavailable)).toBeNull();
  if (entry === "catalog") expect(view.queryByText("不支持服装试穿")).toBeNull();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect(view.getByAltText(canvasCopy.model)).toBeDefined();
  expect(writes()).toHaveLength(0);
  requestImage(view); requestImage(view); await flush();
  const draft = [...h.drafts.values()][0]!;
  expect(draft.command.body.input).toMatchObject({ projectId, modelId: uuid(50),
    selection: { sourceTaskId: uuid(80), outputs: ["model_display"] } });
  expect("mode" in draft.command.body.input).toBe(false);
  expect(writes().filter(call => call[0].endsWith("/submit"))).toHaveLength(1);
  h.complete(draft.command.body.idempotencyKey); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.change(sceneInput(view), { target: { value: "自然光窗边" } }); await flush();
  expect(view.queryByAltText(canvasCopy.result)).toBeNull();
});

it.each(["save", "submit"])("restores a non-garment model display after lost %s receipt without another paid intent", async lost => {
  const h = setup(), id = uuid(961); h.tasks.set(id, designerTask(id, uuid(962))); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  let view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  h.controls.loseSave = lost === "save"; h.controls.loseSubmit = lost === "submit";
  requestImage(view); await flush(); const draft = [...h.drafts.values()][0]!, count = writes().length;
  view.unmount(); view = render(<StudioScreen {...studioProps} />); await flush();
  expect(writes()).toHaveLength(count);
  if (lost === "save") { fireEvent.click(view.getByRole("button", { name: canvasCopy.resume })); await flush(); }
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(0);
  expect([...h.tasks.values()].filter(task => task.agent === "display")).toHaveLength(1);
  h.complete(draft.command.body.idempotencyKey); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
});

it("retains the selected work when changing between scene-only and model display", async () => {
  const h = setup(), first = uuid(971), second = uuid(972);
  for (const id of [first, second]) { h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id); }
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.click(view.getByRole("button", { name: canvasCopy.noModel }));
  fireEvent.click(view.getByRole("button", { name: "应用并返回预览" })); await flush();
  const choices = view.getAllByRole("checkbox", { name: /^选择展示：/ });
  expect(choices[0]!.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(choices[1]!); await flush();
  expect(choices[0]!.getAttribute("aria-checked")).toBe("false");
  expect(choices[1]!.getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: canvasCopy.undo })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.click(view.getByRole("button", { name: "系统模特 A" }));
  fireEvent.click(view.getByRole("button", { name: "应用并返回预览" })); await flush();
  requestImage(view); await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({ projectId: second, modelId: uuid(50) });
});

it("generates a scene from a completed non-garment work, shows authoritative output and hides it after editing", async () => {
  const h = setup(), id = uuid(901); h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(902))); h.complete(id); h.savedWorks.add(id);
  // There is deliberately no usable garment slot: scene generation uses the actual design task.
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  expect(view.getByAltText(canvasCopy.scenePreview)).toBeDefined();
  expect(view.queryByText(canvasCopy.price(2))).toBeNull(); expect(writes()).toHaveLength(0);
  requestImage(view); requestImage(view); await flush();
  expect(within(view.getByTestId("canvas-progress")).queryByText(canvasCopy.price(2))).toBeNull();
  const draft = [...h.drafts.values()][0]!;
  expect(draft.command.body.input).toMatchObject({ projectId: uuid(902), modelId: null,
    selection: { sourceTaskId: h.tasks.get(id)!.design!.taskId, outputs: ["scene"], scene: canvasCopy.defaultScene } });
  expect("mode" in draft.command.body.input).toBe(false);
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(0);
  expect(writes().filter(call => call[0].endsWith("/submit"))).toHaveLength(1);
  h.complete(draft.command.body.idempotencyKey); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.change(sceneInput(view), { target: { value: "新的雪山场景" } }); await flush();
  expect(view.queryByAltText(canvasCopy.result)).toBeNull();
});

it("keeps the scene result visible after an edited scene resumes its lost save receipt in place", async () => {
  const h = setup(), id = uuid(941); h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(942))); h.complete(id); h.savedWorks.add(id);
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.change(sceneInput(view), { target: { value: "自然光窗边" } });
  fireEvent.click(view.getByRole("button", { name: "应用并返回预览" }));
  h.controls.loseSave = true; requestImage(view); await flush();
  fireEvent.click(view.getByRole("button", { name: canvasCopy.resume })); await flush();
  const draft = [...h.drafts.values()][0]!; h.complete(draft.command.body.idempotencyKey);
  h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  expect(writes().filter(call => call[0].endsWith("/submit"))).toHaveLength(1);
});

it("cancels queued scene from the canvas and only shows the server cancellation receipt", async () => {
  const h = setup(), id = uuid(921); h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(922))); h.complete(id); h.savedWorks.add(id);
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view); requestImage(view); await flush();
  expect(view.getByText(canvasCopy.queued)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: canvasCopy.cancelWaiting })); await flush();
  expect(view.getByText(canvasCopy.cancelled)).toBeDefined();
  expect(writes().filter(call => call[0].endsWith("/cancel"))).toHaveLength(1);
  expect(view.queryByRole("button", { name: canvasCopy.cancelWaiting })).toBeNull();
});

it.each([
  ["AI_CREDITS_EXPIRED", copy.error.creditsExpired, 429],
  ["AI_DAILY_QUOTA_EXCEEDED", copy.error.dailyLimit, 429],
  ["AI_ACTIVE_LIMIT_EXCEEDED", copy.error.activeLimit, 429],
  ["AI_OPERATIONS_MONTHLY_LIMIT", copy.error.platformBudget, 429],
  ["AI_OPERATIONS_PAUSED", copy.error.operationsPaused, 503],
] as const)("explains %s and permits a new selection only after definite admission refusal", async (code, message, status) => {
  const h = setup(), id = uuid(931); h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(932))); h.complete(id); h.savedWorks.add(id);
  h.controls.rejectSubmit = code; h.controls.rejectStatus = status;
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view); requestImage(view); await flush();
  expect(view.getByText(message)).toBeDefined();
  expect(view.queryByRole("button", { name: canvasCopy.resume })).toBeNull();
  expect([...h.tasks.values()].filter(task => task.agent === "display")).toHaveLength(0);
  const first = [...h.drafts.keys()][0];
  h.controls.rejectSubmit = ""; requestImage(view); await flush();
  expect([...h.tasks.values()].find(task => task.agent === "display")!.id).not.toBe(first);
});

it.each(["save", "submit"])("recovers a scene after lost %s receipt without confirming or charging a second request", async lost => {
  const h = setup(), id = uuid(911); h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(912))); h.complete(id); h.savedWorks.add(id);
  let view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  h.controls.loseSave = lost === "save"; h.controls.loseSubmit = lost === "submit";
  requestImage(view); await flush(); const draft = [...h.drafts.values()][0]!, count = writes().length;
  view.unmount(); view = render(<StudioScreen {...studioProps} />); await flush();
  expect(writes()).toHaveLength(count);
  if (lost === "save") { fireEvent.click(view.getByRole("button", { name: canvasCopy.resume })); await flush(); }
  expect([...h.tasks.values()].filter(task => task.agent === "display")).toHaveLength(1);
  expect([...h.tasks.values()].find(task => task.agent === "display")!.id).toBe(draft.command.body.idempotencyKey);
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(0);
});
it("scene saved-source: hides unfinished saves without making a confirmation write", async () => {
  const h = setup(), id = uuid(1901); h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(1902))); h.complete(id);
  const view = render(<StudioScreen {...studioProps} />); await flush();
  expect(view.getByText(canvasCopy.noDesign)).toBeDefined();
  expect(writes()).toHaveLength(0);
  expect(h.savedWorks.size).toBe(0);
});
it("scene saved-source: refuses a direct unsaved task even when another saved work exists", async () => {
  const h = setup(), id = uuid(1921), projectId = uuid(1922), other = uuid(1923); h.models.splice(0);
  h.tasks.set(id, designerTask(id, projectId)); h.complete(id);
  h.tasks.set(other, designerTask(other, uuid(1924))); h.complete(other); h.savedWorks.add(other);
  const source = { version: 1 as const, accountId: harness.accountId, agent: "creative" as const, projectId, id };
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  expect(view.getByText(copy.error.sourceUnavailable)).toBeDefined();
  expect(within(view.getByTestId("studio-hero")).queryByAltText(canvasCopy.scenePreview)).toBeNull();
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0); expect(h.drafts.size).toBe(0); expect([...h.savedWorks]).toEqual([other]);
});
it.each(["revoked", "network"])("scene saved-source: stops before draft submission when confirmation becomes %s", async failure => {
  const h = setup(), id = uuid(1931); h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(1932))); h.complete(id); h.savedWorks.add(id);
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  const handler = harness.request.getMockImplementation()!;
  if (failure === "revoked") h.savedWorks.delete(id);
  else harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (path === `/api/ai/agent-tasks/${id}/confirmation`) throw Object.assign(Error("connection lost"), { kind: "network" });
    return handler(path, options);
  });
  requestImage(view); await flush();
  expect(writes()).toHaveLength(0); expect(h.drafts.size).toBe(0);
  expect([...h.tasks.values()].filter(task => task.agent === "display")).toHaveLength(0);
  expect(view.getByText(failure === "revoked" ? copy.error.sourceUnavailable : copy.error.offline)).toBeDefined();
});
it("scene saved-source: generates from an existing confirmation without silently saving again", async () => {
  const h = setup(), id = uuid(1911); h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(1912))); h.complete(id); h.savedWorks.add(id);
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  requestImage(view); await flush();
  expect([...h.tasks.values()].filter(task => task.agent === "display")).toHaveLength(1);
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(0);
  const command = [...h.drafts.values()][0]!.command;
  expect(command.body.input).toMatchObject({ projectId: uuid(1912), selection: { confirmationId: uuid(60), sourceTaskId: h.tasks.get(id)!.design!.taskId } });
});
beforeEach(() => { vi.useFakeTimers(); alertCalls.length = 0; productSummary.value = {}; AppState.currentState = "active"; harness.binding = "synthetic-session-account-A"; harness.accountId = uuid(1); harness.request.mockReset(); harness.commerceRequest.mockReset(); });
afterEach(() => { cleanup(); emitKeyboard(false); vi.useRealTimers(); });

const studioProps = { onOpenConfirmedProduct: vi.fn(), cartIds: [], onAddToCart: vi.fn(), onCheckout: vi.fn(), onMarket: vi.fn(), onOpenAccount: vi.fn(), onCreate: vi.fn() };
const creation = (onComplete = vi.fn(), onDisplay = vi.fn()) => <CreateScreen onComplete={onComplete} onDisplay={onDisplay} onOpenAccount={vi.fn()} />;
async function selectFirstStudioWork(view: ReturnType<typeof render>) {
  const choices = view.getAllByRole("checkbox", { name: /^选择展示：/ });
  expect(choices[0]).toBeDefined();
  expect(choices.every(choice => choice.getAttribute("aria-checked") !== "true")).toBe(true);
  fireEvent.click(choices[0]!); await flush();
}
function displayReference(h: ReturnType<typeof setup>) {
  const task = [...h.tasks.values()].reverse().find(task => task.agent === "display");
  if (!task) throw Error("Missing explicitly opened display fixture");
  return { version: 1 as const, accountId: harness.accountId, projectId: task.projectId, agent: "display" as const, id: task.id };
}
async function openDraft(view: ReturnType<typeof render>, summary?: string) {
  fireEvent.click(view.getByRole("button", { name: "创作草稿" })); await flush();
  const rows = within(view.getByRole("dialog")).getAllByRole("button").filter(button => button.getAttribute("aria-label")?.includes(summary ?? "，"));
  expect(rows.length).toBeGreaterThan(0); fireEvent.click(rows[0]!); await flush();
}
const enterPrompt = (view: ReturnType<typeof render>, prompt = "极简灰色夹克") => fireEvent.change(view.getByLabelText("创作描述"), { target: { value: prompt } });

it("saves the unsent draft on blur, returns to a clean canvas and resumes only from drafts", async () => {
  const h = setup();
  const screen = (focused: boolean) => <RetainedEntry selected={focused} focused={focused}>{creation()}</RetainedEntry>;
  const view = render(screen(true)); await flush();
  enterPrompt(view, "先生成灰色外套"); sendPrompt(view); await flush();
  await finishCreative(h);
  enterPrompt(view, "袖口再改成蓝色，暂时不发送");
  const count = writes().length;
  view.rerender(screen(false)); await flush();
  const reads = harness.request.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(harness.request.mock.calls.length).toBe(reads);
  expect(view.queryByAltText(canvasCopy.design)).toBeNull();
  view.rerender(screen(true)); await flush();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("");
  await openDraft(view, "袖口再改成蓝色");
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("袖口再改成蓝色，暂时不发送");
  expect(view.getByText("先生成灰色外套")).toBeDefined();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect(h.tasks.size).toBe(1); expect(writes()).toHaveLength(count);
  expect(view.queryByText(copy.error.read)).toBeNull();
});

it("keeps the favorite tab and changed outfit on focus return instead of restoring the older generated outfit", async () => {
  const h = setup(); h.sources.favorite.push(garment("favorite", 1801, "旧上衣"), garment("favorite", 1802, "新上衣"));
  const screen = (focused: boolean) => <RetainedEntry selected={focused} focused={focused}><StudioScreen {...studioProps} /></RetainedEntry>;
  const view = render(screen(true)); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.favorites }));
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：旧上衣` }));
  requestImage(view); await flush();
  const id = [...h.tasks.keys()][0]!; h.complete(id);
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：旧上衣` }));
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：新上衣` }));
  expect(view.queryByAltText(canvasCopy.result)).toBeNull();
  const count = writes().length;
  view.rerender(screen(false)); await flush();
  h.models.reverse();
  view.rerender(screen(true)); await flush();
  expect(view.getByRole("tab", { name: canvasCopy.favorites }).getAttribute("aria-selected")).toBe("true");
  expect(view.getByRole("checkbox", { name: `选择展示：新上衣` }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("checkbox", { name: `选择展示：旧上衣` }).getAttribute("aria-checked")).toBe("false");
  expect(view.queryByAltText(canvasCopy.result)).toBeNull();
  expect(writes()).toHaveLength(count);
});

it("keeps model-mode tabs while the first model list is unread instead of showing scene-only instructions", async () => {
  setup(); const handler = harness.request.getMockImplementation()!;
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (path === "/api/ai/system-models") await held;
    return handler(path, options);
  });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  expect(view.getByRole("tab", { name: canvasCopy.favorites })).toBeDefined();
  expect(view.queryByText(canvasCopy.sceneWorks)).toBeNull();
  release(); await flush();
  expect(view.getByRole("tab", { name: canvasCopy.favorites })).toBeDefined();
  expect(writes()).toHaveLength(0);
});
const sendPrompt = (view: ReturnType<typeof render>) => fireEvent.keyDown(view.getByRole("textbox", { name: "创作描述" }), { key: "Enter" });
function requestImage(view: ReturnType<typeof render>) {
  if (view.queryByRole("textbox", { name: "创作描述" })) sendPrompt(view);
  else {
    const button = view.queryByRole("button", { name: canvasCopy.generate })
      ?? view.getByRole("button", { name: studioDraftCopy.generating });
    if (button.getAttribute("aria-label") === studioDraftCopy.generating) expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
  }
}
async function finishCreative(h: ReturnType<typeof setup>) {
  const id = [...h.tasks.keys()][0]!; h.complete(id);
  h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  return id;
}

it.each(["/sessions", "/turns"])("shows submitted text and hides guidance before the %s receipt arrives", async heldPath => {
  setup(); const handler = harness.request.getMockImplementation()!;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    if (options.method === "POST" && path.endsWith(heldPath)) await held;
    return handler(path, options);
  });
  const view = render(creation()); await flush();
  expect(view.getByText("告诉我你想定制的图案或文字")).toBeDefined();
  enterPrompt(view, "一条龙刺绣"); sendPrompt(view); await flush();
  expect(view.getAllByText("一条龙刺绣")).toHaveLength(1);
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("");
  expect(view.queryByText("告诉我你想定制的图案或文字")).toBeNull(); expect(view.queryByText("更多灵感")).toBeNull();
  expect(view.queryByText(canvasCopy.processing)).toBeNull();
  const loading = view.getByTestId("creation-thinking");
  expect(loading.textContent).toContain("正在思考");
  expect(view.queryByTestId("designer-thinking")).toBeNull();
  release(); await flush();
  expect(view.getAllByText("一条龙刺绣")).toHaveLength(1);
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1);
});

it("a submitted description lets the ready AI response start one image; the corner button only confirms it", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view); sendPrompt(view); await flush();
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1); expect(h.tasks.size).toBe(1);
  expect(view.getByText(readyDesign().reply)).toBeDefined(); expect(view.queryByText("选择一个设计方向")).toBeNull();
  expect(view.queryByText("真实场景与需求" )).toBeNull();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("");
  const turn = writes().find(call => call[0].endsWith("/turns"))!;
  expect(turn[1].body).toMatchObject({ attributes: {} });
  const generation = writes().find(call => call[0].endsWith("/generate"))!;
  expect(generation[1].idempotencyKey).toBe(turn[1].idempotencyKey);
  expect(view.queryByRole("button", { name: canvasCopy.confirmDesign })).toBeNull();
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(0);
  await finishCreative(h);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.confirmDesign })); await flush();
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(1);
  expect(writes().filter(call => call[0].endsWith("/generate"))).toHaveLength(1);
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1);
});

it("saves in place only after authoritative confirmation and recovers a lost confirmation with the same key", async () => {
  const h = setup(), onDisplay = vi.fn(), onComplete = vi.fn();
  const handler = harness.request.getMockImplementation()!;
  let loseConfirmation = true;
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    const response = await handler(path, options);
    if (path.endsWith("/confirm") && loseConfirmation) { loseConfirmation = false; throw Error("lost confirmation receipt"); }
    return response;
  });
  const view = render(creation(onComplete, onDisplay)); await flush(); enterPrompt(view); sendPrompt(view); await flush();
  await finishCreative(h);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.confirmDesign })); await flush();
  expect(onDisplay).not.toHaveBeenCalled(); expect(onComplete).not.toHaveBeenCalled();
  expect(view.queryByTestId("creation-saved-ring")).toBeNull();
  expect(view.queryByText(canvasCopy.designSaved)).toBeNull();
  expect(view.getByText(canvasCopy.saveUnconfirmed)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: canvasCopy.confirmDesign })); await flush();
  const confirms = writes().filter(call => call[0].endsWith("/confirm"));
  expect(confirms).toHaveLength(2);
  expect(confirms[0]![1].idempotencyKey).toBe(confirms[1]![1].idempotencyKey);
  expect(onDisplay).not.toHaveBeenCalled();
  expect(view.getByText(canvasCopy.designSaved)).toBeDefined();
  expect(onComplete).not.toHaveBeenCalled();
  expect(writes().filter(call => call[0].endsWith("/generate"))).toHaveLength(1);
});



it("opens the exact confirmed product after saving completes without automatically publishing", async () => {
  const h = setup(), onConfirmedProduct = vi.fn();
  const view = render(<CreateScreen onComplete={vi.fn()} onOpenAccount={vi.fn()} onConfirmedProduct={onConfirmedProduct} />);
  await flush(); enterPrompt(view); sendPrompt(view); await flush(); await finishCreative(h);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.confirmDesign }));
  expect(onConfirmedProduct).not.toHaveBeenCalled();
  await flush();
  expect(onConfirmedProduct).toHaveBeenCalledOnce();
  expect(h.savedWorks.has(onConfirmedProduct.mock.calls[0]![0].source.id)).toBe(true);
  expect(writes().filter(call => /publish|purchase|order/.test(call[0]))).toHaveLength(0);
});

it("hides the confirm control before any generated design exists so a template cannot be saved", async () => {
  setup(); const view = render(creation()); await flush();
  expect(view.queryByRole("button", { name: canvasCopy.confirmDesign })).toBeNull();
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(0);
});

it("waits for the save receipt, ignores repeated taps and retains text typed during saving", async () => {
  const h = setup(), handler = harness.request.getMockImplementation()!;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    const response = await handler(path, options);
    if (path.endsWith("/confirm")) await held;
    return response;
  });
  const view = render(creation()); await flush(); enterPrompt(view); sendPrompt(view); await flush(); await finishCreative(h);
  const save = view.getByRole("button", { name: canvasCopy.confirmDesign });
  fireEvent.click(save); fireEvent.click(save); await flush();
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(1);
  expect(view.getByTestId("canvas-progress")).toBeDefined();
  expect(view.queryByTestId("creation-saved-ring")).toBeNull();
  enterPrompt(view, "保存过程中补充的想法");
  sendPrompt(view); await flush();
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1);
  release(); await flush();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("保存过程中补充的想法");
  expect(view.getByText(canvasCopy.designSaved)).toBeDefined();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
});

it("switches templates without leaking another product's conversation or image and restores its draft", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view, "熔岩模板的设计");
  requestImage(view); await flush(); await finishCreative(h);
  enterPrompt(view, "熔岩模板未发送的修改"); const count = writes().length;
  fireEvent.click(view.getByRole("button", { name: "切换模板" })); fireEvent.click(view.getByText("极昼冰川滑雪服")); await flush();
  expect(view.queryByAltText(canvasCopy.design)).toBeNull(); expect(view.queryByText("熔岩模板的设计")).toBeNull();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("");
  expect(writes()).toHaveLength(count);
  fireEvent.click(view.getByRole("button", { name: "切换模板" })); fireEvent.click(view.getByText("熔岩雪脊滑雪服")); await flush();
  expect(view.queryByText("熔岩模板的设计")).toBeNull();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("");
  await openDraft(view, "熔岩模板未发送的修改");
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
  expect(view.queryByText("只属于熔岩模板")).toBeNull();
  await openDraft(view, "只属于熔岩模板");
  expect(view.getByText("只属于熔岩模板")).toBeDefined(); expect(view.getByText(readyDesign().reply)).toBeDefined();
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1);
});

it("generates from the original creation canvas, prevents a double submit and automatically displays the result without navigation", async () => {
  const h = setup(), onComplete = vi.fn(), onDisplay = vi.fn();
  const view = render(creation(onComplete, onDisplay)); await flush();
  expect(writes()).toHaveLength(0); expect(view.getByTestId("create-hero")).toBeDefined();
  expect(view.queryByText(copy.title.creative)).toBeNull();
  enterPrompt(view); sendPrompt(view); sendPrompt(view); await flush();
  expect(h.tasks.size).toBe(1); expect(writes().filter(call => call[0].endsWith("/generate"))).toHaveLength(1);
  expect(view.getByText(canvasCopy.queued)).toBeDefined(); expect(view.queryByTestId("canvas-generation-spinner")).toBeNull(); expect(view.getByTestId("creation-thinking")).toBeDefined(); expect(view.getByText("极简灰色夹克")).toBeDefined(); expect(view.getByTestId("create-hero")).toBeDefined();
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
  expect(restored.queryByAltText(canvasCopy.design)).toBeNull(); await openDraft(restored);
  expect(restored.getByAltText(canvasCopy.design)).toBeDefined(); expect(writes()).toHaveLength(before);
});

it("keeps observing a work awaiting review and displays its approved result without another submission", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  requestImage(view); await flush();
  const id = [...h.tasks.keys()][0]!;
  h.tasks.set(id, { ...h.tasks.get(id)!, state: "needs_review" });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByText(canvasCopy.needs_review)).toBeDefined(); expect(view.getByTestId("creation-thinking")).toBeDefined(); expect(view.queryByTestId("canvas-generation-spinner")).toBeNull();
  const before = writes().length;
  h.complete(id); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); }); await flush();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect(writes()).toHaveLength(before);
});

it("keeps the last authorized design visible while a revision runs without saving the old task as the revision", async () => {
  const h = setup(), view = render(creation()); await flush();
  enterPrompt(view, "黑色夹克"); sendPrompt(view); await flush();
  const first = await finishCreative(h);
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  enterPrompt(view, "改为蓝色夹克"); sendPrompt(view); await flush();
  const second = [...h.tasks.keys()].find(id => id !== first);
  expect(second).toBeDefined();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect(view.queryByRole("button", { name: canvasCopy.confirmDesign })).toBeNull();
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(0);
});

it("does not postpone task observation when the canvas repeatedly re-renders", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  requestImage(view); await flush();
  const id = [...h.tasks.keys()][0]!;
  h.complete(id); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  const before = writes().length;
  for (let frame = 0; frame < 5; frame++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    view.rerender(creation()); await flush();
  }
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  expect(writes()).toHaveLength(before);
});

it("restores an explicitly saved design in studio and queues try-on without saving again, then shows its model result in place", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  requestImage(view); await flush();
  const creativeId = await finishCreative(h);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.confirmDesign })); await flush();
  expect(h.savedWorks.has(creativeId)).toBe(true);
  const before = writes().length;
  view.rerender(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  expect(view.getByTestId("studio-hero")).toBeDefined(); expect(writes()).toHaveLength(before);
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  expect(view.getByRole("button", { name: "系统模特 A" })).toBeDefined();
  fireEvent.change(sceneInput(view), { target: { value: "自然光摄影棚" } });
  fireEvent.click(view.getByRole("button", { name: "应用并返回预览" }));
  requestImage(view); requestImage(view); await flush();
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(1);
  const display = [...h.drafts.values()].find(draft => draft.command.agent === "display")!;
  expect(display.command.body.input).toMatchObject({ mode: "try_on", modelId: uuid(50), items: [{ source: "work", id: creativeId, slot: "top" }], scene: "自然光摄影棚" });
  expect(h.tasks.size).toBe(2);
  const hero = within(view.getByTestId("studio-hero"));
  expect(hero.getByAltText(canvasCopy.model)).toBeDefined();
  expect(hero.queryByRole("button", { name: "分享当前预览" })).toBeNull();
  expect(hero.getByRole("button", { name: studioDraftCopy.open })).toBeDefined();
  expect(hero.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(hero.getByTestId("canvas-progress")).toBeDefined();
  for (const name of [canvasCopy.source, canvasCopy.favorites, canvasCopy.cart]) expect(view.getByRole("tab", { name })).toBeDefined();
  expect(view.container.querySelector('[data-columns="2"]')).not.toBeNull();
  expect(view.queryByText(canvasCopy.price(2))).toBeNull();
  expect(view.getByText(canvasCopy.queued)).toBeDefined();
  h.complete(display.command.body.idempotencyKey);
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  expect(view.queryByRole("tab", { name: canvasCopy.sceneResult })).toBeNull();
  expect(view.queryByRole("tab", { name: canvasCopy.modelResult })).toBeNull(); // One result needs no redundant selector.
  await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  const total = writes().length; view.unmount(); const restored = render(<StudioScreen {...studioProps} source={displayReference(h)} />); await flush();
  expect(restored.getByAltText(canvasCopy.result)).toBeDefined(); expect(writes()).toHaveLength(total);
});

it.each(["save", "submit"])("recovers a lost %s receipt through the designer session without replaying it after remount", async lost => {
  const h = setup(); h.controls.loseSave = lost === "save"; h.controls.loseSubmit = lost === "submit";
  const view = render(creation()); await flush(); enterPrompt(view);
  requestImage(view); await flush();
  const saved = writes().at(-1)!, count = writes().length;
  view.unmount(); const restored = render(creation()); await flush(); await openDraft(restored); expect(writes()).toHaveLength(count);
  if (lost === "save") {
    expect(h.tasks.size).toBe(0);
    expect(restored.getByText(readyDesign().reply)).toBeDefined();
    expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(1);
  } else {
    expect([...h.tasks.keys()][0]).toBe(saved[1].idempotencyKey);
    expect(h.tasks.size).toBe(1);
  }
});

it("clears private pixels on background and account replacement; late image receipts cannot reappear", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  requestImage(view); await flush(); await finishCreative(h);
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
  requestImage(view); await flush(); await finishCreative(h);
  h.controls.loseSave = lost === "save"; h.controls.loseSubmit = lost === "submit";
  enterPrompt(view, "第二件设计"); requestImage(view); await flush();
  const original = writes().at(-1)!, count = writes().length;
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(writes()).toHaveLength(count + (lost === "save" ? 1 : 0));
  expect([...h.tasks.keys()][1]).toBe(original[1].idempotencyKey);
  expect(h.tasks.size).toBe(2);
  expect(writes().filter(call => call[0].endsWith("/turns"))).toHaveLength(2);
});


it("recovers a rejected private-image read without submitting or charging another generation", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  requestImage(view); await flush();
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
  requestImage(view); await flush();
  const id = [...h.tasks.keys()][0]!;
  h.tasks.set(id, { ...h.tasks.get(id)!, state: "needs_review", reason: "AI_AGENT_UPSTREAM_FAILED", canCancel: false });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByText(canvasCopy.failureHeld)).toBeDefined();
  expect(view.queryByTestId("canvas-generation-spinner")).toBeNull();
  expect(view.queryByTestId("composer-generation-spinner")).toBeNull();
  const reads = harness.request.mock.calls.length, count = writes().length;
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(harness.request.mock.calls).toHaveLength(reads); expect(writes()).toHaveLength(count);
  enterPrompt(view, "修改为灰色夹克"); requestImage(view); await flush();
  expect(writes()).toHaveLength(count);
  // Authoritative resolution releases the hold; only a fresh user action may generate again.
  const held = h.tasks.get(id)!;
  h.tasks.set(id, { ...held, state: "failed", billing: { ...held.billing, state: "released" } });
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(writes()).toHaveLength(count);
  requestImage(view); await flush();
  expect(h.tasks.size).toBe(2);
});

it("ends a settled output review and lets only a new user request start another generation", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view);
  requestImage(view); await flush();
  const id = [...h.tasks.keys()][0]!, task = h.tasks.get(id)!;
  h.tasks.set(id, { ...task, state: "failed", reason: "AI_AGENT_OUTPUT_REVIEW_UNAVAILABLE",
    billing: { ...task.billing, state: "released" }, canCancel: false, assets: [] });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByText(canvasCopy.outputReviewUnavailableReleased)).toBeDefined();
  expect(view.queryByTestId("canvas-generation-spinner")).toBeNull();
  expect(view.queryByTestId("composer-generation-spinner")).toBeNull();
  const count = writes().length;
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); }); await flush();
  expect(writes()).toHaveLength(count);
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(writes()).toHaveLength(count);
  enterPrompt(view, "修改为灰色夹克"); requestImage(view); await flush();
  expect(h.tasks.size).toBe(2);
});

it("opens the cart product details without mutating the saved cart or current display selection", async () => {
  const h = setup(), onOpenProduct = vi.fn(), onOpenCart = vi.fn();
  h.sources.cart.push(garment("cart", 90, "账号购物车商品"));
  const view = render(<StudioScreen {...studioProps} onOpenProduct={onOpenProduct} onOpenCart={onOpenCart} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.cart }));
  expect(harness.request).toHaveBeenCalledWith("/api/ai/try-on/sources?source=cart", expect.objectContaining({ auth: "required" }));
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：账号购物车商品` })); await flush();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  fireEvent.click(within(view.getByTestId("studio-product-side-card")).getByRole("button", { name: "查看账号购物车商品详情" }));
  expect(onOpenCart).not.toHaveBeenCalled(); expect(onOpenProduct).toHaveBeenCalledWith(uuid(2090)); expect(view.getByRole("checkbox", { name: studioProductCopy.select("账号购物车商品") }).getAttribute("aria-checked")).toBe("true"); expect(writes()).toHaveLength(0);
});

it("keeps a valid cart garment selectable when its preview fails and makes retry an independent action", async () => {
  const h = setup(); h.sources.cart.push(garment("cart", 90, "图片暂时失败的外套")); h.controls.imageFailure = true;
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.cart })); await flush();
  const before = harness.request.mock.calls.length;
  fireEvent.click(view.getByRole("button", { name: `${canvasCopy.retryImage} · 图片暂时失败的外套` })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(harness.request.mock.calls.length).toBeGreaterThan(before);
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：图片暂时失败的外套` })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  requestImage(view); await flush();
  const task = [...h.tasks.values()].find(task => task.agent === "display");
  expect(task).toBeDefined();
  h.tasks.set(task!.id, { ...task!, state: "failed", billing: { ...task!.billing, state: "released" } });
  await act(() => vi.advanceTimersByTimeAsync(2000)); await flush();
  expect(view.getByText(canvasCopy.failed)).toBeDefined();
  expect(view.queryByText(copy.previewError)).toBeNull();
  const paidWrites = writes().length;
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(writes()).toHaveLength(paidWrites);
});

it.each([null, uuid(2201)])("refuses a vanished work without falling back to an original product (%s)", async productId => {
  const h = setup(), onOpenProduct = vi.fn(), onOpenCart = vi.fn();
  h.sources.work.push({ ...garment("work", 201, "已确认作品"), productId });
  const view = render(<StudioScreen {...studioProps} onOpenProduct={onOpenProduct} onOpenCart={onOpenCart} />); await flush(); await selectFirstStudioWork(view);
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  fireEvent.click(within(view.getByTestId("studio-product-side-card")).getByRole("button", { name: "查看已确认作品详情" }));
  await flush(); expect(view.getByText(copy.error.unavailable)).toBeDefined();
  expect(onOpenProduct).not.toHaveBeenCalled(); expect(onOpenCart).not.toHaveBeenCalled(); expect(writes()).toHaveLength(0);
});

it("opens quotation only for the explicitly confirmed design and returns without ordinary checkout", async () => {
  const h = setup(); const onCheckout = vi.fn(), onOpenProduct = vi.fn();
  h.tasks.set(uuid(3), designerTask(uuid(3), uuid(2))); h.complete(uuid(3)); h.savedWorks.add(uuid(3));
  const confirmedDesign = { source: { version: 1 as const, accountId: harness.accountId, projectId: uuid(2), agent: "creative" as const, id: uuid(3) },
    design: { taskId: uuid(4), taskVersion: 1, identitySha256: "a".repeat(64) }, confirmationId: uuid(5), replayed: false };
  const view = render(<StudioScreen {...studioProps} confirmedDesign={confirmedDesign} onCheckout={onCheckout} onOpenProduct={onOpenProduct} />); await flush();
  // Clean hero: confirmed work opens custom quotation through the bottom-left selected items card instead of an extra top bar.
  expect(view.queryByText("查看这件作品的定制报价")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  fireEvent.click(within(view.getByTestId("studio-product-side-card")).getByRole("button", { name: `查看${canvasCopy.design}详情` })); await flush();
  expect(studioProps.onOpenConfirmedProduct).toHaveBeenCalledWith(uuid(3));
  expect(onCheckout).not.toHaveBeenCalled(); expect(onOpenProduct).not.toHaveBeenCalled();
});

it.each([false, true])("reads the selected saved work before quotation (scene=%s)", async sceneOnly => {
  const h = setup(), id = uuid(951), onCheckout = vi.fn(), onOpenProduct = vi.fn();
  if (sceneOnly) h.models.splice(0);
  h.tasks.set(id, designerTask(id, uuid(952))); h.complete(id); h.savedWorks.add(id);
  const view = render(<StudioScreen {...studioProps} onCheckout={onCheckout} onOpenProduct={onOpenProduct} />); await flush(); await selectFirstStudioWork(view);
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  fireEvent.click(within(view.getByTestId("studio-product-side-card")).getByRole("button", { name: `查看${canvasCopy.design}详情` })); await flush();
  expect(studioProps.onOpenConfirmedProduct).toHaveBeenCalledWith(id);
  expect(writes().filter(call => call[0].endsWith("/confirm"))).toHaveLength(0);
  expect(harness.request.mock.calls.some(call => call[0] === `/api/ai/agent-tasks/${id}/confirmation` && call[1].method === "GET")).toBe(true);
  expect([...h.savedWorks]).toEqual([id]);
  expect(onCheckout).not.toHaveBeenCalled(); expect(onOpenProduct).not.toHaveBeenCalled();
  expect(writes().filter(call => call[0].endsWith("/submit"))).toHaveLength(0);
});

it("still opens an available favorite product", async () => {
  const h = setup(), onOpenProduct = vi.fn();
  h.sources.favorite.push(garment("favorite", 202, "收藏原款"));
  const view = render(<StudioScreen {...studioProps} onOpenProduct={onOpenProduct} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.favorites }));
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：收藏原款` })); await flush();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  fireEvent.click(within(view.getByTestId("studio-product-side-card")).getByRole("button", { name: "查看收藏原款详情" }));
  expect(onOpenProduct).toHaveBeenCalledWith(uuid(2202)); expect(writes()).toHaveLength(0);
});

it("explains a missing product route instead of silently swallowing the action", async () => {
  const h = setup(); h.sources.favorite.push(garment("favorite", 203, "收藏商品"));
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.favorites }));
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：收藏商品` })); await flush();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  fireEvent.click(within(view.getByTestId("studio-product-side-card")).getByRole("button", { name: "查看收藏商品详情" }));
  expect(view.getByText(canvasCopy.productEntryUnavailable)).toBeDefined(); expect(writes()).toHaveLength(0);
});

it("chooses a product scene for a vehicle film work and keeps the three product tabs available", async () => {
  const h = setup(), id = uuid(1041); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.profiles.set(id, { subject: "vehicle", placement: "vehicle_body" });
  productSummary.value = { name: "石墨灰汽车改色膜", priceMinor: 15900, priceKind: "exact" };
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(view.getByRole("tab", { name: canvasCopy.source })).toBeDefined();
  expect(view.getByRole("tab", { name: canvasCopy.favorites })).toBeDefined();
  expect(view.getByRole("tab", { name: canvasCopy.cart })).toBeDefined();
  expect(view.getByAltText(canvasCopy.scenePreview)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  expect(within(view.getByTestId("studio-product-side-card")).getByText("石墨灰汽车改色膜")).toBeDefined();
  expect(within(view.getByTestId("studio-product-side-card")).getByText("¥159")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  requestImage(view); await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({ modelId: null, projectId: id, selection: { outputs: ["scene"] } });
});

it("chooses the vehicle scene when an owned film work enters directly from creation", async () => {
  const h = setup(), id = uuid(1044); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.profiles.set(id, { subject: "vehicle", placement: "vehicle_body" });
  const source = { version: 1 as const, accountId: harness.accountId, projectId: id, agent: "creative" as const, id };
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  expect(view.getByAltText(canvasCopy.scenePreview)).toBeDefined();
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  requestImage(view); await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({ modelId: null, projectId: id, selection: { outputs: ["scene"] } });
});

it("does not apply a late direct-work recommendation after the user selects another garment", async () => {
  const h = setup(), id = uuid(1049); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.profiles.set(id, { subject: "vehicle", placement: "vehicle_body" }); h.sources.work.push(garment("work", 1050, "后来选择的上衣"));
  let release!: () => void; h.controls.profileDelay = new Promise<void>(resolve => { release = resolve; });
  const source = { version: 1 as const, accountId: harness.accountId, projectId: id, agent: "creative" as const, id };
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：后来选择的上衣" })); await flush();
  await act(async () => { release(); }); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：后来选择的上衣" }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  requestImage(view); await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({ mode: "try_on", items: [{ source: "work", id: uuid(1050), slot: "top" }] });
});

it("does not submit an unclassified direct work without the user's display choice", async () => {
  const h = setup(), id = uuid(1045); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.profiles.set(id, { subject: "unknown", placement: "unknown" });
  const source = { version: 1 as const, accountId: harness.accountId, projectId: id, agent: "creative" as const, id };
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0); expect(h.drafts.size).toBe(0);
});

it("does not count or display an unclassified direct work when there is no person model", async () => {
  const h = setup(), id = uuid(1046); h.models.splice(0); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.profiles.set(id, { subject: "unknown", placement: "unknown" });
  const source = { version: 1 as const, accountId: harness.accountId, projectId: id, agent: "creative" as const, id };
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(within(view.getByTestId("studio-hero")).queryByAltText(canvasCopy.scenePreview)).toBeNull();
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0);
});

it("rechecks an unclassified direct work when the user retries its category read", async () => {
  const h = setup(), id = uuid(1051); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.profiles.set(id, { subject: "unknown", placement: "unknown" });
  const source = { version: 1 as const, accountId: harness.accountId, projectId: id, agent: "creative" as const, id };
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  expect(view.getByText(canvasCopy.profileUnknown)).toBeDefined();
  h.profiles.set(id, { subject: "vehicle", placement: "vehicle_body" });
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(view.getByAltText(canvasCopy.scenePreview)).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("does not submit a direct work if category lookup fails, and allows an explicit retry", async () => {
  const h = setup(), id = uuid(1052); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.profiles.set(id, { subject: "vehicle", placement: "vehicle_body" }); h.controls.profileFailure = true;
  const source = { version: 1 as const, accountId: harness.accountId, projectId: id, agent: "creative" as const, id };
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  expect(view.getByText(canvasCopy.profileFailed)).toBeDefined();
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0); expect(h.drafts.size).toBe(0);
  h.controls.profileFailure = false;
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(view.getByAltText(canvasCopy.scenePreview)).toBeDefined();
});

it("requires an explicit display choice for an unclassified work before adding it", async () => {
  const h = setup(), id = uuid(1042); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.profiles.set(id, { subject: "unknown", placement: "unknown" });
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  const choose = alertCalls.at(-1)?.find(button => button.text === canvasCopy.profileScene);
  expect(choose).toBeDefined(); act(() => choose!.onPress?.()); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(view.getByAltText(canvasCopy.scenePreview)).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("ignores an outdated unknown-category choice after another product was added", async () => {
  const h = setup(), id = uuid(1047); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.sources.work.push(garment("work", 1048, "后来选择的上衣")); h.profiles.set(id, { subject: "unknown", placement: "unknown" });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: /^选择展示：创作作品/ })); await flush();
  const choose = alertCalls.at(-1)?.find(button => button.text === canvasCopy.profileScene);
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：后来选择的上衣" })); await flush();
  expect(choose).toBeDefined(); act(() => choose!.onPress?.()); await flush();
  expect(view.getByText(canvasCopy.replaceStale)).toBeDefined();
  expect(view.getByRole("checkbox", { name: "选择展示：后来选择的上衣" }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("does not add a work when its display classification cannot be read", async () => {
  const h = setup(), id = uuid(1043); h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
  h.controls.profileFailure = true;
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  expect(view.getByText(canvasCopy.profileFailed)).toBeDefined();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("does not count or submit a favorite whose display capability is unavailable", async () => {
  const h = setup();
  h.sources.favorite.push({ ...garment("favorite", 1016, "汽车贴膜"), slot: null, contentPath: null, unavailableReason: "AI_TRY_ON_SLOT_UNAVAILABLE" });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.favorites })); await flush();
  // Unsupported catalog items hide the '+' selector so they cannot be selected or submitted.
  expect(view.queryByRole("checkbox", { name: "选择展示：汽车贴膜" })).toBeNull();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("silently replaces a conflicting garment in 1 step and submits the updated selection", async () => {
  const h = setup();
  h.sources.work.push(garment("work", 1011, "旧上衣"), garment("work", 1012, "新上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：旧上衣" })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：新上衣" })); await flush();
  expect(alertCalls).toHaveLength(0);
  expect(view.getByRole("checkbox", { name: "选择展示：旧上衣" }).getAttribute("aria-checked")).toBe("false");
  expect(view.getByRole("checkbox", { name: "选择展示：新上衣" }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  requestImage(view); await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({ mode: "try_on", items: [{ source: "work", id: uuid(1012), slot: "top" }] });
});

it("restores the previous garment when the user taps Undo after silent replacement", async () => {
  const h = setup(); h.sources.work.push(garment("work", 1015, "已选上衣"), garment("work", 1016, "待选上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：已选上衣" })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：待选上衣" })); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：待选上衣" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: canvasCopy.undo })); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：已选上衣" }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("checkbox", { name: "选择展示：待选上衣" }).getAttribute("aria-checked")).toBe("false");
  expect(writes()).toHaveLength(0);
});

it("clears all selected items via 1-tap Clear in the mini-card and restores them on Undo", async () => {
  const h = setup(); h.sources.work.push(garment("work", 1013, "原上衣"), garment("work", 1014, "长裤", "bottom"));
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：原上衣" })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：长裤" })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，2件" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，2件" }));
  fireEvent.click(within(view.getByTestId("studio-product-side-card")).getByRole("button", { name: studioProductCopy.clearAll })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: canvasCopy.undo })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，2件" })).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("switches cleanly from a garment to a single-work display in 1 step and restores the garment on Undo", async () => {
  const h = setup(), work = uuid(1018);
  h.sources.work.push(garment("work", 1017, "已选上衣"));
  h.tasks.set(work, designerTask(work, work)); h.complete(work); h.savedWorks.add(work); h.nonGarmentWorks.add(work);
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：已选上衣" })); await flush();
  const other = view.getByRole("checkbox", { name: /^选择展示：创作作品/ });
  fireEvent.click(other); await flush();
  expect(alertCalls).toHaveLength(0);
  expect(other.getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("checkbox", { name: "选择展示：已选上衣" }).getAttribute("aria-checked")).toBe("false");
  fireEvent.click(view.getByRole("button", { name: canvasCopy.undo })); await flush();
  expect(other.getAttribute("aria-checked")).toBe("false");
  expect(view.getByRole("checkbox", { name: "选择展示：已选上衣" }).getAttribute("aria-checked")).toBe("true");
  requestImage(view); await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({ mode: "try_on", items: [{ source: "work", id: uuid(1017), slot: "top" }] });
});

it("switches smoothly between a garment and a vehicle work in 1 step with Undo support", async () => {
  const h = setup(), work = uuid(1820), top = garment("work", 1821, "原上衣");
  h.sources.work.push(top); h.tasks.set(work, designerTask(work, work)); h.complete(work); h.savedWorks.add(work); h.nonGarmentWorks.add(work);
  h.profiles.set(work, { subject: "vehicle", placement: "vehicle_body" });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：原上衣" })); await flush();
  const workButton = view.getByRole("checkbox", { name: /^选择展示：创作作品/ });
  fireEvent.click(workButton); await flush();
  expect(alertCalls).toHaveLength(0);
  expect(workButton.getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("checkbox", { name: "选择展示：原上衣" }).getAttribute("aria-checked")).toBe("false");
  fireEvent.click(view.getByRole("button", { name: canvasCopy.undo })); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：原上衣" }).getAttribute("aria-checked")).toBe("true");
  expect(workButton.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(workButton); await flush();
  expect(workButton.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：原上衣" })); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：原上衣" }).getAttribute("aria-checked")).toBe("true");
  expect(workButton.getAttribute("aria-checked")).toBe("false");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
});

it("does not clear the existing garment if the target work display profile lookup fails", async () => {
  const h = setup(), work = uuid(1822), top = garment("work", 1823, "原上衣");
  h.sources.work.push(top); h.tasks.set(work, designerTask(work, work)); h.complete(work); h.savedWorks.add(work); h.nonGarmentWorks.add(work);
  h.controls.profileFailure = true;
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: "选择展示：原上衣" })); await flush();
  fireEvent.click(view.getByRole("checkbox", { name: /^选择展示：创作作品/ })); await flush();
  expect(view.getByText(canvasCopy.profileFailed)).toBeDefined();
  expect(view.getByRole("checkbox", { name: "选择展示：原上衣" }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
});

it("switches cleanly between two single-work displays in 1 step without Alert popups", async () => {
  const h = setup(), first = uuid(1824), second = uuid(1825);
  for (const id of [first, second]) {
    h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id);
    h.profiles.set(id, { subject: "vehicle", placement: "vehicle_body" });
  }
  const view = render(<StudioScreen {...studioProps} />); await flush();
  const cards = view.getAllByRole("checkbox", { name: /^选择展示：创作作品/ });
  fireEvent.click(cards[0]!); await flush();
  fireEvent.click(cards[1]!); await flush();
  expect(alertCalls).toHaveLength(0);
  expect(cards[0]!.getAttribute("aria-checked")).toBe("false");
  expect(cards[1]!.getAttribute("aria-checked")).toBe("true");
});

it("keeps the work's car until the user switches, then binds the selected car to generation", async () => {
  const h=setup(),work=uuid(1800);h.image.expiresAt=new Date(Date.now()+60000).toISOString();
  h.tasks.set(work,designerTask(work,work));h.complete(work);h.savedWorks.add(work);h.nonGarmentWorks.add(work);
  h.profiles.set(work,{subject:"vehicle",placement:"vehicle_body"});
  const view=render(<StudioScreen {...studioProps}/>);await flush();
  fireEvent.click(view.getByRole("checkbox",{name:/^选择展示：创作作品/}));await flush();
  expect(view.getByAltText(canvasCopy.scenePreview)).toBeDefined();
  fireEvent.click(view.getByRole("button",{name:"切换展示车辆"}));await flush();
  expect(view.getByRole("radio",{name:"作品原车"}).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(view.getByRole("radio",{name:"平台轿跑"}));await flush();
  fireEvent.click(view.getByRole("button",{name:"应用并返回预览"}));await flush();
  expect(view.getByAltText("所选车辆原图")).toBeDefined();
  fireEvent.error(view.getByAltText("所选车辆原图"));await flush();
  expect((view.getByRole("button",{name:canvasCopy.generate}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(view.getByRole("button",{name:canvasCopy.retryRead}));await flush();
  expect(view.getByAltText("所选车辆原图")).toBeDefined();
  requestImage(view);await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({modelId:null,
    vehicle:{id:uuid(1700),sha256:"b".repeat(64),revision:"v1"},selection:{outputs:["scene"]}});
  const id=[...h.drafts.keys()][0]!;h.complete(id);h.image.expiresAt=new Date(Date.now()+60000).toISOString();
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  view.unmount();const restored=render(<StudioScreen {...studioProps} source={displayReference(h)}/>);await flush();
  expect(restored.getByAltText(canvasCopy.result)).toBeDefined();
  fireEvent.click(restored.getByRole("button",{name:"切换展示车辆"}));await flush();
  expect(restored.getByRole("radio",{name:"平台轿跑"}).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(restored.getByRole("radio",{name:"作品原车"}));await flush();
  fireEvent.click(restored.getByRole("button",{name:"应用并返回预览"}));await flush();
  expect(restored.queryByAltText(canvasCopy.result)).toBeNull();
  expect(restored.getByAltText(canvasCopy.scenePreview)).toBeDefined();
});

it("binds an uploaded personal vehicle to the film display without replacing the work", async () => {
  const h=setup(),work=uuid(1801);h.image.expiresAt=new Date(Date.now()+60000).toISOString();
  h.tasks.set(work,designerTask(work,work));h.complete(work);h.savedWorks.add(work);h.nonGarmentWorks.add(work);
  h.profiles.set(work,{subject:"vehicle",placement:"vehicle_body"});
  const picker=await import("../src/platform/media/materials/albumPicker");
  vi.mocked(picker.pickAlbumFile).mockResolvedValueOnce({uri:"file://car.png",name:"car.png",contentType:"image/png",byteLength:300,md5:"d".repeat(32)});
  const preview={id:uuid(1701),name:"car.png",contentType:"image/png",byteLength:300,
    previewUrl:"https://synthetic.invalid/api/ai/materials/preview?token="+"a".repeat(43),
    previewExpiresAt:new Date(Date.now()+300000).toISOString(),publicUrl:`https://synthetic.invalid/api/ai/materials/${uuid(1701)}/public`};
  harness.commerceRequest.mockImplementation(async(path:string)=>path==="/api/ai/materials/uploads"?{id:uuid(1701),state:"ready",material:preview}:{items:[],cart_version:"1",item_limit:50});
  const view=render(<StudioScreen {...studioProps}/>);await flush();
  fireEvent.click(view.getByRole("checkbox",{name:/^选择展示：创作作品/}));await flush();
  fireEvent.click(view.getByRole("button",{name:"切换展示车辆"}));await flush();
  fireEvent.click(view.getByRole("button",{name:"上传我的车辆"}));await flush();
  fireEvent.click(view.getByRole("button",{name:"应用并返回预览"}));await flush();
  expect(view.getByAltText("所选车辆原图")).toBeDefined();
  requestImage(view);await flush();
  expect([...h.drafts.values()][0]!.command.body.input).toMatchObject({vehicle:{id:uuid(1701),sha256:"c".repeat(64),revision:"c".repeat(64)},
    selection:{sourceTaskId:h.tasks.get(work)!.design!.taskId,outputs:["scene"]}});
});

it.each(["work-first", "garment-first"])("handles rapid cross-mode selections cleanly without hiding either item (%s)", async order => {
  const h = setup(), work = uuid(1020);
  h.sources.work.push(garment("work", 1019, "上衣"));
  h.tasks.set(work, designerTask(work, work)); h.complete(work); h.savedWorks.add(work); h.nonGarmentWorks.add(work);
  const view = render(<StudioScreen {...studioProps} />); await flush();
  const garmentButton = view.getByRole("checkbox", { name: "选择展示：上衣" });
  const workButton = view.getByRole("checkbox", { name: /^选择展示：创作作品/ });
  act(() => { fireEvent.click(order === "work-first" ? workButton : garmentButton); fireEvent.click(order === "work-first" ? garmentButton : workButton); });
  await flush();
  expect(garmentButton.getAttribute("aria-checked")).toBe("false");
  expect(workButton.getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(writes()).toHaveLength(0);
});

it("keeps compatible garments across tabs, silently swaps a conflicting slot with undo, and generates the selected outfit", async () => {
  const h = setup();
  const top = garment("work", 101, "上衣"), bottom = garment("favorite", 102, "长裤", "bottom"), outerwear = garment("cart", 103, "外套", "outerwear");
  h.sources.work.push(top);
  h.sources.favorite.push(bottom, { ...garment("favorite", 104, "同一件上衣"), garmentKey: top.garmentKey });
  h.sources.cart.push(outerwear, garment("cart", 105, "另一件上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.favorites }));
  expect(view.getByRole("checkbox", { name: `选择展示：同一件上衣` }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：长裤` }));
  fireEvent.click(view.getByRole("tab", { name: canvasCopy.cart }));
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：外套` }));
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：另一件上衣` })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，3件" })).toBeDefined();
  expect(view.getByRole("checkbox", { name: `选择展示：另一件上衣` }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: canvasCopy.undo })); await flush();
  expect(view.getByRole("checkbox", { name: `选择展示：另一件上衣` }).getAttribute("aria-checked")).toBe("false");
  expect(writes()).toHaveLength(0);
  requestImage(view); requestImage(view); await flush();
  const draft = [...h.drafts.values()][0]!;
  expect(draft.command.body.input).toMatchObject({ mode: "try_on", modelId: uuid(50), items: [
    { source: "work", id: uuid(101), slot: "top" }, { source: "favorite", id: uuid(102), slot: "bottom" }, { source: "cart", id: uuid(103), slot: "outerwear" },
  ] });
  expect(writes().filter(call => call[0].endsWith("/submit"))).toHaveLength(1);
  h.complete(draft.command.body.idempotencyKey);
  h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  expect(view.queryByText(canvasCopy.completed)).toBeNull();
  const count = writes().length;
  view.unmount(); const restored = render(<StudioScreen {...studioProps} source={displayReference(h)} />); await flush();
  expect(restored.getByAltText(canvasCopy.result)).toBeDefined();
  expect(restored.getByRole("button", { name: "查看当前搭配商品，3件" })).toBeDefined();
  expect(writes()).toHaveLength(count);
  fireEvent.click(restored.getByRole("checkbox", { name: `选择展示：上衣` })); await flush();
  expect(restored.queryByAltText(canvasCopy.result)).toBeNull();
  expect(writes()).toHaveLength(count);
});

it("keeps a no-model choice and hides generate until a real completed scene source is selected", async () => {
  const h = setup(); h.sources.work.push(garment("work", 111, "上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush();
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.click(view.getByRole("button", { name: canvasCopy.noModel }));
  expect(view.getByRole("button", { name: canvasCopy.noModel }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: "应用并返回预览" }));
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0);
});

it("clears studio result/source pixels on background and discards another account's late reads", async () => {
  const h = setup(); h.sources.work.push(garment("work", 121, "上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  expect(view.getByAltText(canvasCopy.design)).toBeDefined();
  requestImage(view); await flush();
  const id = [...h.tasks.keys()][0]!; h.complete(id); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  const count = writes().length;
  act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(callback => callback("background")); }); await flush();
  expect(view.queryByAltText(canvasCopy.result)).toBeNull(); expect(view.queryByAltText(canvasCopy.design)).toBeNull();
  let release!: () => void; h.controls.imageDelay = new Promise<void>(resolve => { release = resolve; });
  act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(callback => callback("active")); }); await flush();
  h.tasks.clear(); h.drafts.clear(); h.sources.work.splice(0); harness.binding = "synthetic-session-account-B"; harness.accountId = uuid(2);
  view.rerender(<StudioScreen {...studioProps} />); await flush(); release(); await flush();
  expect(view.queryByAltText(canvasCopy.result)).toBeNull(); expect(view.queryByAltText(canvasCopy.design)).toBeNull();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined(); expect(writes()).toHaveLength(count);
});

it("shows catalog failure through existing retry UI instead of inventing an empty successful list", async () => {
  setup(); const handler = harness.request.getMockImplementation()!;
  harness.request.mockImplementation((path: string, options: MobileApiRequestOptions) => path.startsWith("/api/ai/try-on/sources")
    ? Promise.reject(Object.assign(Error("feature disabled"), { code: "AI_REAL_USER_TRAFFIC_DISABLED" })) : handler(path, options));
  const view = render(<StudioScreen {...studioProps} />); await flush();
  expect(view.getByText(copy.error.serviceDisabled)).toBeDefined(); expect(view.queryByText(canvasCopy.noDesign)).toBeNull();
  expect(view.getByRole("button", { name: canvasCopy.retryRead })).toBeDefined(); expect(writes()).toHaveLength(0);
});

it.each(["save", "submit"])("restores a lost try-on %s receipt without another command or a charge on remount", async lost => {
  const h = setup(); h.sources.work.push(garment("work", 131, "上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  h.controls.loseSave = lost === "save"; h.controls.loseSubmit = lost === "submit";
  requestImage(view); await flush();
  const original = [...h.drafts.values()][0]!, count = writes().length;
  view.unmount(); const restored = render(<StudioScreen {...studioProps} />); await flush();
  expect(writes()).toHaveLength(count); expect(restored.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  if (lost === "save") { fireEvent.click(restored.getByRole("button", { name: canvasCopy.resume })); await flush(); }
  expect(h.tasks.size).toBe(1); expect([...h.tasks.keys()]).toEqual([original.command.body.idempotencyKey]);
  expect([...h.drafts.values()]).toEqual([original]);
});

it("does not let an older finished outfit override an explicit new creation source", async () => {
  const h = setup(); h.sources.work.push(garment("work", 141, "旧上衣"), garment("work", 142, "新上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  requestImage(view); await flush();
  h.complete([...h.tasks.keys()][0]!); const count = writes().length; view.unmount();
  const restored = render(<StudioScreen {...studioProps} source={{ version: 1, agent: "creative", accountId: harness.accountId, id: uuid(142), projectId: uuid(142) }} />); await flush();
  expect(restored.getByRole("checkbox", { name: `选择展示：新上衣` }).getAttribute("aria-checked")).toBe("true");
  expect(restored.queryByAltText(canvasCopy.result)).toBeNull(); expect(writes()).toHaveLength(count);
});

it("keeps a new model choice when an old outfit restoration finishes late", async () => {
  const h = setup(); h.sources.work.push(garment("work", 151, "上衣"));
  h.models.push({ id: uuid(51), title: "系统模特 B", contentPath: `/api/ai/system-models/${uuid(51)}/content` });
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  requestImage(view); await flush();
  h.complete([...h.tasks.keys()][0]!); view.unmount();
  const handler = harness.request.getMockImplementation()!; let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  harness.request.mockImplementation(async (path: string, options: MobileApiRequestOptions) => {
    const response = await handler(path, options);
    if (path === `/api/ai/try-on/sources/work/${uuid(151)}`) await hold;
    return response;
  });
  const restored = render(<StudioScreen {...studioProps} source={displayReference(h)} />); await flush(); const count = writes().length;
  fireEvent.click(restored.getByRole("button", { name: "切换数字人" }));
  fireEvent.click(restored.getByRole("button", { name: "系统模特 B" })); finish(); await flush();
  expect(restored.getByRole("button", { name: "系统模特 B" }).getAttribute("aria-selected")).toBe("true");
  expect(restored.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(restored.queryByAltText(canvasCopy.result)).toBeNull(); expect(writes()).toHaveLength(count);
});

it("keeps the first default model across a server list reorder on focus return", async () => {
  const h = setup(); h.sources.work.push(garment("work", 161, "上衣"));
  h.models.push({ id: uuid(51), title: "系统模特 B", contentPath: `/api/ai/system-models/${uuid(51)}/content` });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(callback => callback("background")); }); await flush();
  h.models.reverse();
  act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(callback => callback("active")); }); await flush();
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  expect(view.getByRole("button", { name: "系统模特 A" }).getAttribute("aria-selected")).toBe("true");
  expect(view.getByRole("button", { name: "系统模特 B" }).getAttribute("aria-selected")).toBe("false");
  expect(writes()).toHaveLength(0);
});

it("unlocks a definitively rejected outfit, ignores that draft on refresh and submits the newly selected garment", async () => {
  const h = setup(); h.sources.work.push(garment("work", 171, "原上衣"), garment("work", 172, "新上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  h.controls.rejectSubmit = "AI_TRY_ON_SLOT_CHANGED";
  requestImage(view); await flush();
  expect(h.tasks.size).toBe(0); const rejectedId = [...h.drafts.keys()][0]!;
  fireEvent.click(view.getByRole("button", { name: canvasCopy.retryRead })); await flush();
  const replacement = view.getByRole("checkbox", { name: `选择展示：新上衣` }) as HTMLButtonElement;
  fireEvent.click(view.getByRole("checkbox", { name: `选择展示：原上衣` })); await flush();
  expect(replacement.disabled).toBe(false); fireEvent.click(replacement);
  h.controls.rejectSubmit = "";
  requestImage(view); await flush();
  expect(h.tasks.size).toBe(1); const task = [...h.tasks.values()][0]!;
  expect(task.id).not.toBe(rejectedId); expect(task.tryOn?.items).toEqual([{ source: "work", id: uuid(172), slot: "top" }]);
});

it("does not unlock an unknown transport error merely because it contains a source-rejection code", async () => {
  const h = setup(); h.sources.work.push(garment("work", 181, "原上衣"), garment("work", 182, "新上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  h.controls.rejectSubmit = "AI_TRY_ON_SLOT_CHANGED"; h.controls.rejectKind = "network";
  requestImage(view); await flush();
  const original = [...h.drafts.values()][0]!;
  const replacement = view.getByRole("checkbox", { name: `选择展示：新上衣` }) as HTMLButtonElement;
  expect(replacement.disabled).toBe(true); fireEvent.click(replacement);
  h.controls.rejectSubmit = "";
  fireEvent.click(view.getByRole("button", { name: canvasCopy.resume })); await flush();
  expect([...h.tasks.keys()]).toEqual([original.command.body.idempotencyKey]);
  expect([...h.tasks.values()][0]?.tryOn?.items).toEqual([{ source: "work", id: uuid(181), slot: "top" }]);
});

it.each([false, true])("keeps the original outfit after a lost submit then an admission rejection (remount=%s)", async remount => {
  const h = setup(); h.sources.work.push(garment("work", 191, "原上衣"), garment("work", 192, "新上衣"));
  let view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  h.controls.rejectSubmit = "REQUEST_FAILED"; h.controls.rejectKind = "network";
  requestImage(view); await flush();
  const original = [...h.drafts.values()][0]!, count = writes().length;
  if (remount) { view.unmount(); view = render(<StudioScreen {...studioProps} />); await flush(); }
  expect(writes()).toHaveLength(count);
  h.controls.rejectSubmit = "AI_TRY_ON_SLOT_CHANGED"; h.controls.rejectKind = "server";
  fireEvent.click(view.getByRole("button", { name: canvasCopy.resume })); await flush();
  const replacement = view.getByRole("checkbox", { name: `选择展示：新上衣` }) as HTMLButtonElement;
  expect(replacement.disabled).toBe(true); fireEvent.click(replacement);
  h.controls.rejectSubmit = "";
  fireEvent.click(view.getByRole("button", { name: canvasCopy.resume })); await flush();
  expect([...h.tasks.keys()]).toEqual([original.command.body.idempotencyKey]);
  expect([...h.tasks.values()][0]?.tryOn?.items).toEqual([{ source: "work", id: uuid(191), slot: "top" }]);
  expect(h.drafts.size).toBe(1);
});
it("shows server stage changes in creation without submitting again while polling", async () => {
  const h = setup(), view = render(creation()); await flush(); enterPrompt(view); requestImage(view); await flush();
  const id = [...h.tasks.keys()][0]!, before = writes().length;
  expect(view.getByText(canvasCopy.queued)).toBeDefined();
  h.tasks.set(id, { ...h.tasks.get(id)!, state: "processing" });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByText(canvasCopy.processing)).toBeDefined();
  h.tasks.set(id, { ...h.tasks.get(id)!, state: "delivering" });
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); }); await flush();
  expect(view.getByText(canvasCopy.delivering)).toBeDefined();
  h.complete(id); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); await flush();
  expect(view.queryByText(canvasCopy.delivering)).toBeNull();
  expect(view.getByAltText(canvasCopy.design)).toBeDefined(); expect(writes()).toHaveLength(before);
});

const deletions = () => harness.request.mock.calls.filter(call => call[1].method === "DELETE");
async function askToDelete(view: ReturnType<typeof render>, card: HTMLElement) {
  // DOM boundary invokes the native long-press callback; real gesture timing remains a device check.
  fireEvent.contextMenu(card); await flush();
  fireEvent.click(within(view.getAllByRole("dialog")[0]!).getByRole("button", { name: removalCopy.remove })); await flush();
}
it("long-press manages only own works without selecting or deleting, and cancel preserves selection", async () => {
  const h = setup(); h.sources.work.push(garment("work", 501, "作品甲"), garment("work", 502, "作品乙"));
  h.sources.favorite.push(garment("favorite", 503, "收藏甲")); h.sources.cart.push(garment("cart", 504, "购物车甲"));
  const view = render(<StudioScreen {...studioProps} />); await flush();
  const second = view.getByRole("button", { name: `查看作品乙详情` });
  await askToDelete(view, second);
  expect(second.getAttribute("aria-selected")).toBe("false"); expect(deletions()).toHaveLength(0);
  fireEvent.click(within(view.getAllByRole("dialog")[0]!).getAllByRole("button", { name: removalCopy.cancel }).at(-1)!); await flush();
  expect(view.queryAllByRole("dialog")).toHaveLength(0); expect(deletions()).toHaveLength(0);
  for (const [tab, title] of [[canvasCopy.favorites, "收藏甲"], [canvasCopy.cart, "购物车甲"]]) {
    fireEvent.click(view.getByRole("tab", { name: tab! })); await flush();
    fireEvent.contextMenu(view.getByRole("button", { name: `查看${title}详情` })); await flush();
    expect(view.queryAllByRole("dialog")).toHaveLength(0);
  }
  expect(writes()).toHaveLength(0);
});
it("confirms once, sends the generation ID, clears selection and ignores a stale catalog after deletion", async () => {
  const h = setup(), item = garment("work", 511, "待删除作品"); h.sources.work.push(item); h.controls.staleWorkRead = true;
  let release!: () => void; h.controls.deleteDelay = new Promise<void>(resolve => { release = resolve; });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  await askToDelete(view, view.getByRole("button", { name: `查看${item.title}详情` }));
  const confirm = within(view.getAllByRole("dialog")[0]!).getByRole("button", { name: removalCopy.confirm });
  fireEvent.click(confirm); fireEvent.click(confirm); await flush();
  expect(deletions()).toHaveLength(1);
  expect(deletions()[0]![0]).toBe(`/api/ai/private-results/${item.id}`);
  expect(deletions()[0]![1]).toMatchObject({ auth: "required", replayPolicy: "never" });
  expect(view.getByRole("button", { name: `查看${item.title}详情` })).toBeDefined();
  await act(async () => release()); await flush();
  expect(view.queryAllByRole("dialog")).toHaveLength(0);
  expect(view.queryByRole("button", { name: `查看${item.title}详情` })).toBeNull();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0);
});
it.each(["scene", "non-garment"])("removes a selected %s work without selecting another work or keeping its image", async mode => {
  const h = setup(), first = uuid(521), second = uuid(522);
  for (const id of [first, second]) { h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id); h.nonGarmentWorks.add(id); }
  if (mode === "scene") h.models.splice(0);
  const source = { version: 1 as const, accountId: harness.accountId, agent: "creative" as const, projectId: first, id: first };
  const view = render(<StudioScreen {...studioProps} source={source} />); await flush();
  const cards = view.getAllByRole("button", { name: /^查看.*详情(?:，这件商品暂不支持服装试穿)?$/ });
  const chosen = cards.find(card => card.getAttribute("aria-selected") === "true")!;
  expect(chosen).toBeDefined();
  await askToDelete(view, chosen);
  fireEvent.click(within(view.getAllByRole("dialog")[0]!).getByRole("button", { name: removalCopy.confirm })); await flush();
  expect(deletions()[0]![0]).toBe(`/api/ai/private-results/${first}`);
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  if (mode === "scene") expect(view.queryByAltText(canvasCopy.scenePreview)).toBeNull();
  expect(view.getAllByRole("button", { name: /^查看.*详情(?:，这件商品暂不支持服装试穿)?$/ })).toHaveLength(1);
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0);
});
it("keeps an unrelated selected garment when deleting another work and offers an accessibility action", async () => {
  const h = setup(); h.sources.work.push(garment("work", 531, "保留作品"), garment("work", 532, "删除作品"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  fireEvent.keyDown(view.getByRole("button", { name: `查看删除作品详情` }), { key: "ContextMenu" }); await flush();
  fireEvent.click(within(view.getAllByRole("dialog")[0]!).getByRole("button", { name: removalCopy.remove })); await flush();
  fireEvent.click(within(view.getAllByRole("dialog")[0]!).getByRole("button", { name: removalCopy.confirm })); await flush();
  expect(view.getByRole("button", { name: `查看保留作品详情` }).getAttribute("aria-selected")).toBe("true");
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined(); expect(writes()).toHaveLength(0);
});
it("does not pretend a failed deletion succeeded; closing refreshes and clears the uncertain selection", async () => {
  const h = setup(); h.sources.work.push(garment("work", 541, "保留作品")); h.controls.rejectDelete = true;
  const view = render(<StudioScreen {...studioProps} />); await flush();
  await askToDelete(view, view.getByRole("button", { name: `查看保留作品详情` }));
  fireEvent.click(within(view.getAllByRole("dialog")[0]!).getByRole("button", { name: removalCopy.confirm })); await flush();
  expect(view.getByText(removalCopy.unknown)).toBeDefined(); expect(deletions()).toHaveLength(1);
  expect(view.getByRole("button", { name: `查看保留作品详情` })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: removalCopy.refresh })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(view.queryByRole("button", { name: canvasCopy.generate })).toBeNull();
  expect(writes()).toHaveLength(0); expect(deletions()).toHaveLength(1);
});
it("retries a lost deletion reply only on an explicit tap using the same ID", async () => {
  const h = setup(), item = garment("work", 551, "待删除作品"); h.sources.work.push(item); h.controls.loseDelete = true;
  const view = render(<StudioScreen {...studioProps} />); await flush();
  await askToDelete(view, view.getByRole("button", { name: `查看${item.title}详情` }));
  fireEvent.click(view.getByRole("button", { name: removalCopy.confirm })); await flush();
  expect(view.getByText(removalCopy.unknown)).toBeDefined(); expect(deletions()).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: removalCopy.retry })); await flush();
  expect(deletions()).toHaveLength(2); expect(deletions()[1]![0]).toBe(deletions()[0]![0]);
  expect(view.queryAllByRole("dialog")).toHaveLength(0); expect(writes()).toHaveLength(0);
});
it("holds the result as unknown on blur and never applies a late deletion to a different account", async () => {
  const h = setup(); h.sources.work.push(garment("work", 561, "旧账号作品"));
  let release!: () => void; h.controls.deleteDelay = new Promise<void>(resolve => { release = resolve; });
  const screen = (focused: boolean) => <RetainedEntry selected={focused} focused={focused}><StudioScreen {...studioProps} /></RetainedEntry>;
  const view = render(screen(true)); await flush();
  await askToDelete(view, view.getByRole("button", { name: `查看旧账号作品详情` }));
  fireEvent.click(view.getByRole("button", { name: removalCopy.confirm })); await flush();
  view.rerender(screen(false)); await flush(); expect(view.queryAllByRole("dialog")).toHaveLength(0);
  view.rerender(screen(true)); await flush(); expect(view.getByText(removalCopy.unknown)).toBeDefined();
  expect(deletions()).toHaveLength(1);
  harness.binding = "synthetic-session-account-B"; harness.accountId = uuid(2);
  h.sources.work = [garment("work", 562, "新账号作品")];
  view.rerender(screen(true)); await flush();
  await act(async () => release()); await flush();
  expect(view.queryAllByRole("dialog")).toHaveLength(0);
  expect(view.getByRole("button", { name: `查看新账号作品详情` })).toBeDefined(); expect(writes()).toHaveLength(0);
});
it("does not offer deletion while an outfit is being generated", async () => {
  const h = setup(); h.sources.work.push(garment("work", 571, "生成中的作品"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view); requestImage(view); await flush();
  fireEvent.contextMenu(view.getByRole("button", { name: `查看生成中的作品详情` })); await flush();
  expect(view.queryAllByRole("dialog")).toHaveLength(0); expect(deletions()).toHaveLength(0);
});

it("hides a delivered scene when its selected source is deleted without dispatching a replacement", async () => {
  const h = setup(), id = uuid(581); h.models.splice(0);
  h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id);
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view); requestImage(view); await flush();
  const display = [...h.drafts.values()][0]!.command.body.idempotencyKey;
  h.complete(display); h.image.expiresAt = new Date(Date.now() + 60_000).toISOString();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined(); const count = writes().length;
  await askToDelete(view, view.getByRole("button", { name: /^查看.*详情$/ }));
  fireEvent.click(view.getByRole("button", { name: removalCopy.confirm })); await flush();
  expect(view.queryByAltText(canvasCopy.result)).toBeNull();
  expect(view.queryByAltText(canvasCopy.scenePreview)).toBeNull();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(writes()).toHaveLength(count);
});
it("does not resurrect a removed scene source when its image arrives after deletion", async () => {
  const h = setup(), id = uuid(591); h.models.splice(0);
  h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id);
  let release!: () => void; h.controls.imageDelay = new Promise<void>(resolve => { release = resolve; });
  const view = render(<StudioScreen {...studioProps} />); await flush();
  await askToDelete(view, view.getByRole("button", { name: /^查看.*详情$/ }));
  fireEvent.click(view.getByRole("button", { name: removalCopy.confirm })); await flush();
  await act(async () => release()); await flush();
  expect(view.queryByAltText(canvasCopy.scenePreview)).toBeNull();
  expect(view.queryByRole("button", { name: /^查看.*详情$/ })).toBeNull();
  expect(writes()).toHaveLength(0);
});

it("removes a displayed garment only after revealing and pressing remove, preserving its saved source", async () => {
  const h = setup(); h.sources.work.push(garment("work", 701, "保留的商品"));
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  const panel = within(view.getByTestId("studio-product-side-card"));
  expect(panel.queryByRole("button", { name: studioProductCopy.removeItem("保留的商品") })).toBeNull();
  fireEvent.keyDown(panel.getByRole("button", { name: studioProductCopy.view("保留的商品") }), { key: "ContextMenu" });
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  fireEvent.click(panel.getByRole("button", { name: studioProductCopy.removeItem("保留的商品") })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(view.getByRole("checkbox", { name: studioProductCopy.select("保留的商品") }).getAttribute("aria-checked")).toBe("false");
  expect(h.sources.work).toHaveLength(1); expect(deletions()).toHaveLength(0); expect(writes()).toHaveLength(0);
});
it("clears a scene display without deleting the saved design or auto-selecting it again", async () => {
  const h = setup(), id = uuid(702); h.models.splice(0);
  h.tasks.set(id, designerTask(id, id)); h.complete(id); h.savedWorks.add(id);
  const view = render(<StudioScreen {...studioProps} />); await flush(); await selectFirstStudioWork(view);
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  const panel = within(view.getByTestId("studio-product-side-card"));
  fireEvent.keyDown(panel.getByRole("button", { name: studioProductCopy.view(canvasCopy.design) }), { key: "ContextMenu" });
  fireEvent.click(panel.getByRole("button", { name: studioProductCopy.removeItem(canvasCopy.design) })); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(view.queryByAltText(canvasCopy.scenePreview)).toBeNull();
  expect([...h.savedWorks]).toEqual([id]); expect(deletions()).toHaveLength(0); expect(writes()).toHaveLength(0);
  view.rerender(<StudioScreen {...studioProps} />); await flush();
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
});

it("opens an empty studio without stale history warnings, retains a short return and clears the outfit/result after 30 minutes", async () => {
  const h = setup(); h.sources.work.push(garment("work", 3001, "本次上衣"));
  const stale = { ...designerTask(uuid(3002), uuid(3003)), agent: "display" as const, state: "unavailable" as const, design: null, assets: [], canCancel: false };
  h.tasks.set(stale.id, stale);
  const screen = (focused: boolean) => <RetainedEntry selected={focused} focused={focused}><StudioScreen {...studioProps} /></RetainedEntry>;
  const view = render(screen(true)); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：本次上衣" }).getAttribute("aria-checked")).toBe("false");
  expect(view.queryByText(copy.error.unavailable)).toBeNull(); expect(view.queryByText(copy.error.sourceUnavailable)).toBeNull();
  await selectFirstStudioWork(view); requestImage(view); await flush();
  const generated = [...h.tasks.values()].find(task => task.id !== stale.id)!; h.complete(generated.id);
  const delivered = h.tasks.get(generated.id)!;
  h.tasks.set(delivered.id, { ...delivered, assets: delivered.assets.map(asset => ({ ...asset, expiresAt: new Date(Date.now() + 7_200_000).toISOString() })) });
  h.image.expiresAt = new Date(Date.now() + 7_200_000).toISOString();
  await act(() => vi.advanceTimersByTimeAsync(2000)); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined(); const count = writes().length;
  view.rerender(screen(false)); await flush(); vi.setSystemTime(Date.now() + 29 * 60_000);
  view.rerender(screen(true)); await flush();
  expect(view.getByAltText(canvasCopy.result)).toBeDefined();
  expect(view.getByRole("checkbox", { name: "选择展示：本次上衣" }).getAttribute("aria-checked")).toBe("true");
  view.rerender(screen(false)); await flush(); vi.setSystemTime(Date.now() + 30 * 60_000);
  view.rerender(screen(true)); await flush();
  expect(view.getByRole("checkbox", { name: "选择展示：本次上衣" }).getAttribute("aria-checked")).toBe("false");
  expect(view.getByRole("button", { name: "查看当前搭配商品，0件" })).toBeDefined();
  expect(view.queryByAltText(canvasCopy.result)).toBeNull(); expect(view.queryByText(copy.error.unavailable)).toBeNull();
  expect(writes()).toHaveLength(count); expect(h.tasks.has(generated.id)).toBe(true); expect(h.sources.work).toHaveLength(1);
});

it("consumes the profile drafts request once across canvas remounts", async () => {
  setup();
  const screen = (token: number) => <CreateScreen openDraftsToken={token} onComplete={vi.fn()} onOpenAccount={vi.fn()} />;
  const view = render(screen(0)); await flush();
  enterPrompt(view, "独立草稿记录");
  view.rerender(screen(1)); await flush();
  const row = within(view.getByRole("dialog")).getAllByRole("button").find(button => button.getAttribute("aria-label")?.includes("独立草稿记录"));
  expect(row).toBeDefined();
  fireEvent.click(row!); await flush();
  expect(view.queryByRole("dialog")).toBeNull();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("独立草稿记录");
  view.rerender(screen(2)); await flush();
  expect(view.getByRole("dialog")).toBeDefined();
});

it("restores a cleared outfit once and expires a later undo after 3800 ms", async () => {
  const h = setup();
  h.sources.work.push(garment("work", 3301, "原上衣"), garment("work", 3302, "新上衣"));
  const view = render(<StudioScreen {...studioProps} />); await flush();
  const pick = (name: string) => view.getByRole("checkbox", { name: "选择展示：" + name });
  fireEvent.click(pick("原上衣")); await flush();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  fireEvent.click(view.getByRole("button", { name: "清空" })); await flush();
  expect(pick("原上衣").getAttribute("aria-checked")).toBe("false");
  fireEvent.click(view.getByRole("button", { name: canvasCopy.undo })); await flush();
  expect(pick("原上衣").getAttribute("aria-checked")).toBe("true");
  fireEvent.click(pick("新上衣")); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(3799); });
  expect(view.getByRole("button", { name: canvasCopy.undo })).toBeDefined();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(view.queryByRole("button", { name: canvasCopy.undo })).toBeNull();
  expect(pick("新上衣").getAttribute("aria-checked")).toBe("true");
});

it.each(["确认并下单", "去展示效果"])("keeps the selected generation identity through %s after version rollback", async destination => {
  const h = setup(), order = vi.fn(), display = vi.fn();
  const view = render(<CreateScreen onComplete={vi.fn()} onOpenAccount={vi.fn()} onConfirmedProduct={order} onDisplay={display} />);
  await flush();
  enterPrompt(view, "第一版"); sendPrompt(view); await flush();
  const first = await finishCreative(h);
  enterPrompt(view, "第二版"); sendPrompt(view); await flush();
  const second = [...h.tasks.keys()].at(-1)!;
  expect(second).not.toBe(first);
  h.complete(second);
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
  fireEvent.click(view.getByRole("button", { name: "v1" })); await flush();
  expect(view.getByRole("button", { name: "v1，当前预览" })).toBeDefined();
  if (destination === "去展示效果") {
    const count = writes().length;
    act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(callback => callback("background")); }); await flush();
    act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(callback => callback("active")); }); await flush();
    expect(writes()).toHaveLength(count);
    expect(view.getByRole("button", { name: "v1，当前预览" })).toBeDefined();
  }
  fireEvent.click(view.getByRole("button", { name: canvasCopy.confirmDesign }));
  const button = view.getByText(destination);
  fireEvent.click(button); fireEvent.click(button); await flush();
  const go = destination === "确认并下单" ? order : display;
  expect(go).toHaveBeenCalledOnce();
  expect(go.mock.calls[0]![0].source.id).toBe(first);
  expect(h.savedWorks.has(first)).toBe(true);
  expect(h.savedWorks.has(second)).toBe(false);
  expect(writes().filter(call => /publish|purchase|order/.test(call[0]))).toHaveLength(0);
});
