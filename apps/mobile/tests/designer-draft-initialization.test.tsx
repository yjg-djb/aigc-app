import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDesignerDraftWorkspace, type DesignerDraftWorkspace } from "../src/features/create/designerDraftWorkspace";
import { ProductAttributePanel } from "../src/features/create/ProductAttributePanel";
import { useDesignerSession } from "../src/features/create/useDesignerSession";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import type { DesignerClient } from "../src/shared/ai/designerClient/types";
import type { DesignerDraft, DesignerWorkspaceClient } from "../src/shared/ai/designerWorkspaceClient";
import type { PublicCatalogRepository } from "../src/shared/catalog/publicCatalogRepository";
import type { PublicProductDetail, PublicCatalogPresentationRead } from "../src/shared/catalog/publicCatalogTypes";
import { AppState } from "./native-test-boundary";
import { designerSession, designerTemplate, designerUuid } from "./designer-fixtures";

const catalog = vi.hoisted(() => ({ getProductDetail: vi.fn<PublicCatalogRepository["getProductDetail"]>() }));
vi.mock("../src/shared/catalog/publicCatalogRepository", async importOriginal => ({ ...await importOriginal<object>(), createPublicCatalogRepository: () => catalog }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: { requestWithMetadata: vi.fn() } }));
const workspaces: DesignerDraftWorkspace[] = [];
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function setup(id = designerUuid(601), binding = "synthetic-initialization-A") {
  const client = {
    latest: vi.fn<DesignerClient["latest"]>(async () => null),
    get: vi.fn<DesignerClient["get"]>(async currentId => designerSession({ id: currentId, projectId: currentId, attributes: { tone: "会话旧银色" } })),
    create: vi.fn<DesignerClient["create"]>(async (_template, attributes, currentId) => designerSession({ id: currentId, projectId: currentId, attributes })),
    turn: vi.fn<DesignerClient["turn"]>(), generate: vi.fn<DesignerClient["generate"]>(), generation: vi.fn<DesignerClient["generation"]>(),
  } satisfies DesignerClient;
  const storage = {
    readDraft: vi.fn<DesignerWorkspaceClient["readDraft"]>(),
    saveDraft: vi.fn<DesignerWorkspaceClient["saveDraft"]>(async (currentId, input) => ({ sessionId: currentId, text: input.text, attributes: input.attributes, revision: input.expectedRevision + 1, pendingTurnId: input.pendingTurnId ?? null, updatedAt: new Date().toISOString() })),
    credits: vi.fn<DesignerWorkspaceClient["credits"]>(), drafts: vi.fn<DesignerWorkspaceClient["drafts"]>(), templates: vi.fn<DesignerWorkspaceClient["templates"]>(),
  } satisfies DesignerWorkspaceClient;
  const workspace = createDesignerDraftWorkspace(binding, designerTemplate, client, storage, id);
  workspaces.push(workspace);
  return { workspace, client, storage };
}
const saved = (id: string, changes: Partial<DesignerDraft> = {}): DesignerDraft => ({ sessionId: id, text: "服务端原描述", attributes: { tone: "银色", material: "925银", size: "12号", detail: "保留原细节" }, revision: 7, updatedAt: "2026-10-04T00:00:00.123Z", pendingTurnId: null, ...changes });
const settle = async () => { for (let n = 0; n < 40; n++) await Promise.resolve(); };
const uiSettle = () => act(settle);
function Focus({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value>{children}</ScreenFocusContext.Provider>; }
beforeEach(() => { vi.useFakeTimers(); AppState.currentState = "active"; });
afterEach(async () => {
  cleanup();
  for (const workspace of workspaces) { await workspace.flush(); workspace.controller.suspend(); }
  workspaces.length = 0; catalog.getProductDetail.mockReset(); vi.useRealTimers();
});

it("restores untouched fields without producing a save or paid command", async () => {
  const h = setup(), remote = saved(h.workspace.id); h.storage.readDraft.mockResolvedValue(remote);
  await h.workspace.initialize();
  expect(h.workspace.controller.snapshot()).toMatchObject({ draft: remote.text, attributes: remote.attributes });
  expect(h.workspace.needsSync()).toBe(false); expect(await h.workspace.flush()).toBe(true);
  expect(h.storage.saveDraft).not.toHaveBeenCalled(); expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});
it("preserves a local text edit made during a pending read while restoring untouched attributes", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setDraft("本次新描述");
  read.resolve(saved(h.workspace.id)); await initializing;
  expect(h.workspace.controller.snapshot()).toMatchObject({ draft: "本次新描述", attributes: saved(h.workspace.id).attributes });
  expect(h.workspace.needsSync()).toBe(true); await h.workspace.flush();
  expect(h.storage.saveDraft).toHaveBeenCalledExactlyOnceWith(h.workspace.id, expect.objectContaining({ text: "本次新描述", expectedRevision: 7, pendingTurnId: null }));
});
it("keeps only changed local attribute keys and adopts untouched server fields", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setAttributes({ tone: "金色" });
  read.resolve(saved(h.workspace.id)); await initializing;
  expect(h.workspace.controller.snapshot()).toMatchObject({ draft: "服务端原描述", attributes: { tone: "金色", material: "925银", size: "12号", detail: "保留原细节" } });
  await h.workspace.flush(); expect(h.storage.saveDraft.mock.calls[0]?.[1]).toMatchObject({ expectedRevision: 7, attributes: { tone: "金色", material: "925银", size: "12号", detail: "保留原细节" } });
});
it("retains an explicit text clear after typing before restoration finishes", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setDraft("临时输入"); h.workspace.controller.setDraft("");
  read.resolve(saved(h.workspace.id)); await initializing; await h.workspace.flush();
  expect(h.workspace.controller.snapshot().draft).toBe(""); expect(h.storage.saveDraft.mock.calls[0]?.[1].text).toBe("");
});
it("retains actual attribute removal and empty-value edits without removing untouched keys", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setAttributes({ tone: "金色", size: "14号" }); h.workspace.controller.setAttributes({ size: "" });
  read.resolve(saved(h.workspace.id)); await initializing;
  expect(h.workspace.controller.snapshot().attributes).toEqual({ material: "925银", size: "", detail: "保留原细节" });
});
it("does not treat no-op setter calls as local changes", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setDraft(""); h.workspace.controller.setAttributes({});
  read.resolve(saved(h.workspace.id)); await initializing;
  expect(h.workspace.controller.snapshot()).toMatchObject({ draft: "服务端原描述", attributes: saved(h.workspace.id).attributes });
  expect(h.workspace.needsSync()).toBe(false); expect(h.storage.saveDraft).not.toHaveBeenCalled();
});
it("saves edits after an authoritative null draft with revision zero without creating another session", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setDraft("还没有保存的新草稿"); h.workspace.controller.setAttributes({ tone: "金色" });
  expect(await h.workspace.flush()).toBe(false); expect(h.storage.saveDraft).not.toHaveBeenCalled();
  read.resolve(null); await initializing; expect(await h.workspace.flush()).toBe(true);
  expect(h.storage.saveDraft).toHaveBeenCalledExactlyOnceWith(h.workspace.id, expect.objectContaining({ expectedRevision: 0, text: "还没有保存的新草稿", attributes: { tone: "金色" }, pendingTurnId: null }));
  expect(h.client.create).not.toHaveBeenCalled(); expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});
it("keeps edits made before initialization starts and after a failed read across explicit retry", async () => {
  const h = setup(); h.storage.readDraft.mockRejectedValueOnce(Error("synthetic offline")).mockResolvedValueOnce(saved(h.workspace.id, { revision: 11 }));
  h.workspace.controller.setAttributes({ tone: "金色" });
  await expect(h.workspace.initialize()).rejects.toThrow("synthetic offline");
  h.workspace.controller.setDraft("重试前的新描述");
  expect(await h.workspace.flush()).toBe(false); await h.workspace.initialize(); await h.workspace.flush();
  expect(h.storage.saveDraft.mock.calls[0]?.[1]).toMatchObject({ text: "重试前的新描述", attributes: { tone: "金色", material: "925银" }, expectedRevision: 11 });
  expect(h.storage.readDraft).toHaveBeenCalledTimes(2); expect(h.client.create).not.toHaveBeenCalled();
});
it("coalesces initialization reads and treats remote hydration as no local mutation", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const a = h.workspace.initialize(), b = h.workspace.initialize(); expect(a).toBe(b);
  read.resolve(saved(h.workspace.id)); await Promise.all([a, b]); await h.workspace.initialize();
  expect(h.storage.readDraft).toHaveBeenCalledTimes(1); await vi.advanceTimersByTimeAsync(1000); expect(h.storage.saveDraft).not.toHaveBeenCalled();
});
it("preserves local display edits while an authoritative pending turn still blocks initialization and writes", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setAttributes({ tone: "金色" });
  const rejection = expect(initializing).rejects.toThrow("DRAFT_TURN_UNCONFIRMED");
  read.resolve(saved(h.workspace.id, { pendingTurnId: designerUuid(602) })); await rejection;
  expect(h.workspace.controller.snapshot().attributes).toMatchObject({ tone: "金色", material: "925银" });
  expect(h.workspace.initialized()).toBe(false); expect(h.workspace.snapshot().error).toContain("发送结果待确认");
  await vi.advanceTimersByTimeAsync(1000); expect(await h.workspace.flush()).toBe(false); await h.workspace.controller.submit("creative-v1");
  expect(h.storage.saveDraft).not.toHaveBeenCalled(); expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});
it("uses fresh retry authority for untouched fields instead of treating prior hydration as user input", async () => {
  const h = setup();
  h.storage.readDraft.mockResolvedValueOnce(saved(h.workspace.id, { pendingTurnId: designerUuid(602) })).mockResolvedValueOnce(saved(h.workspace.id, { revision: 8, text: "服务端随后描述", attributes: { tone: "银色", material: "新材质", size: "新尺寸" } }));
  await expect(h.workspace.initialize()).rejects.toThrow("DRAFT_TURN_UNCONFIRMED");
  h.workspace.controller.setAttributes({ ...h.workspace.controller.snapshot().attributes, tone: "金色" });
  await h.workspace.initialize(); await h.workspace.flush();
  expect(h.storage.saveDraft.mock.calls[0]?.[1]).toMatchObject({ expectedRevision: 8, pendingTurnId: null, text: "服务端随后描述", attributes: { tone: "金色", material: "新材质", size: "新尺寸" } });
  expect(h.workspace.controller.snapshot().attributes).not.toHaveProperty("detail");
});
it("starts the existing 450 ms autosave only after restoration completes", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setAttributes({ tone: "金色" });
  await vi.advanceTimersByTimeAsync(1000); expect(h.storage.saveDraft).not.toHaveBeenCalled();
  read.resolve(saved(h.workspace.id)); await initializing;
  await vi.advanceTimersByTimeAsync(449); expect(h.storage.saveDraft).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1); expect(h.storage.saveDraft).toHaveBeenCalledTimes(1);
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});
it("allows cleanup flush to retain edited input after a suspended view's restoration completes", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); h.workspace.controller.setAttributes({ tone: "金色" }); h.workspace.controller.suspend();
  expect(await h.workspace.flush()).toBe(false); read.resolve(saved(h.workspace.id)); await initializing;
  expect(await h.workspace.flush()).toBe(true); expect(h.storage.saveDraft.mock.calls[0]?.[1]).toMatchObject({ attributes: { tone: "金色" }, expectedRevision: 7 });
  expect(h.client.get).not.toHaveBeenCalled(); expect(h.client.turn).not.toHaveBeenCalled();
});
it("isolates field patches and server revisions between separately owned workspaces", async () => {
  const a = setup(designerUuid(611), "synthetic-account-A"), b = setup(designerUuid(612), "synthetic-account-B"), aRead = deferred<DesignerDraft | null>(), bRead = deferred<DesignerDraft | null>();
  a.storage.readDraft.mockReturnValue(aRead.promise); b.storage.readDraft.mockReturnValue(bRead.promise);
  const aInit = a.workspace.initialize(), bInit = b.workspace.initialize();
  a.workspace.controller.setAttributes({ tone: "A金色" }); b.workspace.controller.setAttributes({ tone: "B黑色" });
  bRead.resolve(saved(b.workspace.id, { revision: 22 })); await bInit; await b.workspace.flush();
  aRead.resolve(saved(a.workspace.id, { revision: 33 })); await aInit; await a.workspace.flush();
  expect(a.storage.saveDraft.mock.calls[0]).toEqual([a.workspace.id, expect.objectContaining({ expectedRevision: 33, attributes: expect.objectContaining({ tone: "A金色" }) })]);
  expect(b.storage.saveDraft.mock.calls[0]).toEqual([b.workspace.id, expect.objectContaining({ expectedRevision: 22, attributes: expect.objectContaining({ tone: "B黑色" }) })]);
});
it("preserves current disabled-view attribute edits when networking later enables restoration", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const hook = renderHook(({ enabled }) => useDesignerSession(h.workspace, enabled), { initialProps: { enabled: false }, wrapper: Focus });
  act(() => hook.result.current.setAttributes({ tone: "金色" }));
  expect(h.storage.readDraft).not.toHaveBeenCalled(); hook.rerender({ enabled: true }); await uiSettle();
  await act(async () => { read.resolve(saved(h.workspace.id)); await settle(); });
  expect(hook.result.current).toMatchObject({ attributes: { tone: "金色", material: "925银" }, draft: "服务端原描述", loading: false });
  expect(h.client.get).toHaveBeenCalledTimes(1); expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});

it.each([false, true])("keeps session attribute restoration available after a null draft with text editing %s", async edit => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise);
  const initializing = h.workspace.initialize(); if (edit) h.workspace.controller.setDraft("仅文字编辑");
  read.resolve(null); await initializing; h.workspace.controller.activate(h.client); await settle();
  expect(h.workspace.controller.snapshot()).toMatchObject({ draft: edit ? "仅文字编辑" : "", attributes: { tone: "会话旧银色" } });
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});

function productPage(): PublicCatalogPresentationRead<PublicProductDetail, "none"> {
  const id = designerUuid(620), deliveryDays = { minimum: 2, maximum: 3 }, shipping = { method: "快递", fee: 0 };
  return { auth: "none", scope: "public-product-detail", clientRequestId: "synthetic", requestId: "synthetic", traceId: null, value: {
    product: { id, name: "戒指", storeId: null, category: "product", resourceType: "product", description: null, coverUrl: null, gallery: [], basePrice: 100, currency: "CNY", deliveryDays, afterSalesSummary: "", shipping, priceVersion: "v1", priceUpdatedAt: "2026-10-04T00:00:00Z", customizable: true, metadata: {}, store: null },
    variants: { total: 2, nextCursor: null, items: [
      { id: designerUuid(621), productId: id, name: "银色", attributes: { 材质: "925银", 颜色: "银色", 戒围: "12号" }, imageUrl: null, stock: 5, price: 100, priceVersion: "v1" },
      { id: designerUuid(622), productId: id, name: "金色", attributes: { 材质: "18K金", 颜色: "金色", 戒围: "14号" }, imageUrl: null, stock: 5, price: 100, priceVersion: "v1" },
    ] },
    commerce: { checkedAt: "2026-10-04T00:00:00Z", deliveryDays, afterSalesSummary: "", shipping, priceVersion: "v1", priceUpdatedAt: "2026-10-04T00:00:00Z" },
    reviews: { average: 0, total: 0, items: [], nextCursor: null },
  } };
}
it("keeps an actual product-attribute selection made while the selected draft's read is still pending", async () => {
  const h = setup(), read = deferred<DesignerDraft | null>(); h.storage.readDraft.mockReturnValue(read.promise); catalog.getProductDetail.mockResolvedValue(productPage());
  function CanvasAttributePath() {
    const view = useDesignerSession(h.workspace, true);
    return <><output data-testid="restoring">{String(view.loading)}</output><ProductAttributePanel productId={designerUuid(620)} title="戒指" value={view.attributes} onChange={view.setAttributes} onClose={() => {}} /></>;
  }
  const view = render(<Focus><CanvasAttributePath /></Focus>); await uiSettle();
  expect(view.getByTestId("restoring").textContent).toBe("true");
  // This is the actual panel and hook wiring used at CreateScreen:370. The
  // separate composer is locked during restore; the attribute chips are not.
  fireEvent.click(view.getByRole("button", { name: "金色" }));
  expect(h.workspace.controller.snapshot().attributes).toEqual({ material: "18K金", tone: "金色", size: "14号" });
  await act(async () => { read.resolve(saved(h.workspace.id)); await settle(); });
  expect(h.workspace.controller.snapshot()).toMatchObject({ draft: "服务端原描述", attributes: { material: "18K金", tone: "金色", size: "14号", detail: "保留原细节" } });
  expect(view.getByTestId("restoring").textContent).toBe("false");
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});
