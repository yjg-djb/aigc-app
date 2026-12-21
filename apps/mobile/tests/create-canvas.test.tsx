const state = vi.hoisted(() => {
  // Metro's bundled static assets are inert numbers in this DOM-only native boundary.
  Object.assign(globalThis, { require: () => 1 });
  return { status: "signed-out", binding: null as string | null, request: vi.fn(), write: vi.fn(), saveIntent: vi.fn(), pickAlbumFile: vi.fn(async () => null as { uri: string; name: string; contentType: string; byteLength: number; md5: string } | null), draft: null as import("../src/shared/ai/aiDesignDraftState").AiDesignDraftState | null };
});
vi.mock("../src/platform/media/materials/albumPicker", () => ({ pickAlbumFile: (...args: unknown[]) => state.pickAlbumFile(...(args as [])) }));
vi.mock("../src/platform/network/materialFileUpload", () => ({ uploadMaterialFile: vi.fn() }));
vi.mock("../src/features/create/useCreateViews", () => ({ useCreateViews: (template: { image: unknown }) => ({ count: 1, index: 0, source: template.image, loading: false, error: false, select: vi.fn(), retry: vi.fn() }) }));
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { zhCN } from "../src/shared/messages/zh-CN";
import { agentWorkspaceCopy as agentCopy } from "../src/shared/messages/agentWorkspace";
import { aiCanvasCopy } from "../src/shared/messages/aiCanvas";

vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: { request: state.request, requestWithMetadata: state.write } }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({
  status: state.status, operation: null, sessionBinding: state.binding, busy: false,
  accountRead: { status: state.status === "authenticated" ? "ready" : "authentication-required" },
  account: state.status === "authenticated" ? { profile: { accountStatus: "active" } } : null,
  verify: vi.fn(),
}) }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => false }));
vi.mock("../src/features/create/useShopTemplates", async () => { const { testShopCatalog } = await import("./shop-template-fixtures"); return { useShopTemplates: () => testShopCatalog }; });
vi.mock("../src/features/create/useAiDesignDraft", async () => {
  const { initialAiDesignDraftState } = await import("../src/shared/ai/aiDesignDraftState");
  return { useAiDesignDraft: () => ({ state: state.draft ?? initialAiDesignDraftState, saveIntent: state.saveIntent, createDraft: state.write }) };
});
vi.mock("react-native", async importOriginal => {
  const native = await importOriginal<Record<string, unknown>>();
  return { ...native,
    Image: ({ accessibilityLabel, source }: { accessibilityLabel?: string; source?: { uri?: string } | number }) => <span role="img" aria-label={accessibilityLabel} data-source={typeof source === "object" && source ? source.uri ?? "" : String(source ?? "")} />,
    Modal: ({ visible, children }: { visible?: boolean; children?: import("react").ReactNode }) => visible ? <div role="dialog">{children}</div> : null,
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1, scale: 1 }),
    Pressable: ({ accessibilityRole, accessibilityState, accessibilityLabel, children, disabled, onPress, onLongPress }: { accessibilityRole?: "button" | "tab"; accessibilityState?: { selected?: boolean }; accessibilityLabel?: string; children?: import("react").ReactNode; disabled?: boolean; onPress?: () => void; onLongPress?: () => void }) => <button role={accessibilityRole} aria-selected={accessibilityState?.selected} aria-label={accessibilityLabel} disabled={disabled} onClick={onPress} onContextMenu={event => { event.preventDefault(); if (!disabled) onLongPress?.(); }}>{children}</button>,
  };
});

import { CreateScreen } from "../src/features/create/CreateScreen";
import { AiDesignDraftWorkspace } from "../src/features/create/AiDesignDraftWorkspace";
import { initialAiDesignDraftState } from "../src/shared/ai/aiDesignDraftState";
import { createStudioOverlays } from "../src/shared/messages/createStudioOverlays.zh-CN";

beforeEach(() => { state.status = "signed-out"; state.binding = null; state.draft = null; state.request.mockReset(); state.write.mockReset(); state.saveIntent.mockReset(); state.pickAlbumFile.mockReset(); state.pickAlbumFile.mockResolvedValue(null); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("replaces the angle button with an accessible draft entry without inventing views", () => {
  const account = vi.fn();
  const view = render(<CreateScreen onComplete={vi.fn()} onOpenAccount={account} />);
  expect(view.queryByRole("button", { name: /切换产品视角/ })).toBeNull();
  expect(view.queryByRole("tab", { name: "背面" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "创作草稿" }));
  expect(account).toHaveBeenCalledOnce();
  expect(state.write).not.toHaveBeenCalled();
});

it("opens designer rename on long press only, saves on confirm, and discards cancelled edits", () => {
  const view = render(<CreateScreen onComplete={vi.fn()} onOpenAccount={vi.fn()} />);
  const nameButton = view.getByRole("button", { name: "自定义 AI 设计师" });
  fireEvent.click(nameButton);
  expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.contextMenu(nameButton);
  fireEvent.change(view.getByLabelText(createStudioOverlays.designer.input), { target: { value: "不保存的备注" } });
  fireEvent.click(view.getByRole("button", { name: "取消" }));
  expect(view.queryByText("不保存的备注")).toBeNull();
  fireEvent.contextMenu(view.getByRole("button", { name: "自定义 AI 设计师" }));
  expect((view.getByLabelText(createStudioOverlays.designer.input) as HTMLInputElement).value).toBe("AI 设计师");
  fireEvent.change(view.getByLabelText(createStudioOverlays.designer.input), { target: { value: "   " } });
  expect((view.getByRole("button", { name: "保存" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(view.getByLabelText(createStudioOverlays.designer.input), { target: { value: "  服装设计师  " } });
  fireEvent.click(view.getByRole("button", { name: "保存" }));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(view.getByText("服装设计师")).toBeDefined();
  expect(state.write).not.toHaveBeenCalled();
});

it("changes designer avatar on long press via album and supports restoring default on next long press", async () => {
  state.pickAlbumFile.mockResolvedValueOnce({ uri: "file:///local/designer-avatar.jpg", name: "avatar.jpg", contentType: "image/jpeg", byteLength: 2048, md5: "abc" });
  const view = render(<CreateScreen onComplete={vi.fn()} onOpenAccount={vi.fn()} />);
  const avatarButton = view.getByRole("button", { name: createStudioOverlays.designer.avatarLabel });
  const initialSource = avatarButton.querySelector("span")?.getAttribute("data-source");
  fireEvent.click(avatarButton);
  expect(state.pickAlbumFile).not.toHaveBeenCalled();
  await act(async () => { fireEvent.contextMenu(avatarButton); await Promise.resolve(); });
  expect(state.pickAlbumFile).toHaveBeenCalledWith(true);
  expect(avatarButton.querySelector("span")?.getAttribute("data-source")).toBe("file:///local/designer-avatar.jpg");
  fireEvent.contextMenu(avatarButton);
  expect(view.getByRole("button", { name: createStudioOverlays.designer.avatarChoose })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: createStudioOverlays.designer.avatarReset }));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(avatarButton.querySelector("span")?.getAttribute("data-source")).toBe(initialSource);
  expect(state.write).not.toHaveBeenCalled();
});

it("keeps the canvas browsable, hides confirm until a stage completes, and redirects signed-out actions to login", () => {
  const account = vi.fn(), complete = vi.fn();
  const view = render(<CreateScreen onComplete={complete} onOpenAccount={account} />);
  expect(view.getByRole("button", { name: zhCN.createCanvas.signInToDescribe })).toBeDefined();
  expect(view.queryByLabelText("创作描述")).toBeNull();
  expect(view.getByRole("button", { name: "自定义 AI 设计师" })).toBeDefined();
  expect(view.queryByText(zhCN.aiWorkspace.creationTitle)).toBeNull();
  expect(view.queryByText(zhCN.aiWorkspace.title)).toBeNull();
  expect(view.queryByLabelText(zhCN.aiWorkspace.taskId)).toBeNull();
  expect(view.queryByRole("button", { name: aiCanvasCopy.confirmDesign })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: zhCN.createCanvas.signInToDescribe }));
  expect(account).toHaveBeenCalledTimes(1);
  expect(complete).not.toHaveBeenCalled();
  expect(state.request).not.toHaveBeenCalled();
  expect(state.write).not.toHaveBeenCalled();
});

it("asks for login before a visitor writes a draft so authentication cannot discard typed text", () => {
  const account = vi.fn();
  const view = render(<CreateScreen onComplete={() => undefined} onOpenAccount={account} />);
  fireEvent.click(view.getByRole("button", { name: zhCN.createCanvas.signInToDescribe }));
  expect(account).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole("button", { name: zhCN.entries.create.quickPrompts[0] }));
  expect(account).toHaveBeenCalledTimes(2);
  expect(state.write).not.toHaveBeenCalled();
});

it("keeps the original canvas and description when service connection fails", async () => {
  state.status = "authenticated"; state.binding = "synthetic-session-account-A";
  const complete = vi.fn();
  const view = render(<CreateScreen onComplete={complete} onOpenAccount={() => undefined} />);
  const prompt = zhCN.entries.create.quickPrompts[0];
  fireEvent.click(view.getByRole("button", { name: prompt }));
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe(prompt);
  fireEvent.keyDown(view.getByRole("textbox", { name: "创作描述" }), { key: "Enter" });
  expect(view.queryByText(agentCopy.title.creative)).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe(prompt);
  expect(view.queryByText("选择一个设计方向")).toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect(state.request).not.toHaveBeenCalled();
  expect(state.write.mock.calls.filter(call => call[1].method === "POST").every(call => call[0] === "/api/ai/designer/sessions")).toBe(true);
  expect(view.getByText("草稿尚未保存，请重试")).toBeDefined();
});

it("never opens task tools and clears canvas input on account change", () => {
  state.status = "authenticated"; state.binding = "synthetic-session-account-A";
  const props = { onComplete: () => undefined, onOpenAccount: () => undefined };
  const view = render(<CreateScreen {...props} />);
  fireEvent.change(view.getByLabelText("创作描述"), { target: { value: "仅属于 A 的描述" } });
  expect(view.queryByRole("button", { name: aiCanvasCopy.confirmDesign })).toBeNull();
  expect(view.queryByText(agentCopy.title.creative)).toBeNull();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("仅属于 A 的描述");
  state.status = "authenticated"; state.binding = "synthetic-session-account-B";
  view.rerender(<CreateScreen {...props} />);
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("");
  expect(state.write.mock.calls.filter(call => call[1].method === "POST").every(call => call[1].expectedSessionBinding === "synthetic-session-account-A")).toBe(true);
});

it("shows shop templates with their source and no fake owned-work inventory", () => {
  const view = render(<CreateScreen onComplete={() => undefined} onOpenAccount={() => undefined} />);
  fireEvent.click(view.getByRole("button", { name: "切换模板" }));
  expect(view.getByLabelText("搜索商品或店铺")).toBeDefined();
  expect(view.getByRole("tab", { name: "关注" })).toBeDefined();
  expect(view.getAllByText("测试店铺")).toHaveLength(2);
  expect(view.queryByText(zhCN.createCanvas.localReferenceBody)).toBeNull();
  expect(view.queryByRole("tab", { name: "我的作品" })).toBeNull();
  expect(view.queryByText("Z.D.Y LAB 店铺")).toBeNull();
  expect(state.request).not.toHaveBeenCalled();
  expect(state.write).not.toHaveBeenCalled();
});

for (const pending of [false, true]) {
  it(`moves canvas text into an existing draft only explicitly and respects an unresolved save (${pending})`, () => {
    const id = "80000000-0000-4000-8000-000000000027";
    state.draft = { ...initialAiDesignDraftState, phase: pending ? "unconfirmed" : "ready", sessionId: id,
      pending: pending ? { operation: "intent", key: "original-save", expectedVersion: 1 } : null,
      session: { id, stage: "intent", status: "active", version: 1, template: { title: "已保存的草稿", productType: "服装" }, manufacturingProfile: {},
        intent: { prompt: "服务端原说明" }, strategies: [], finalDesign: {}, generationJob: null, createdAt: "2026-09-08T00:00:00Z", updatedAt: "2026-09-08T00:00:00Z" },
    };
    const view = render(<AiDesignDraftWorkspace binding="synthetic-session-account-A" onBack={() => undefined} canvasDraft={{ name: "画布作品", productType: "服装", prompt: "画布中的新描述" }} />);
    expect((view.getByLabelText(zhCN.aiDraft.prompt) as HTMLInputElement).value).toBe("服务端原说明");
    expect(state.saveIntent).not.toHaveBeenCalled();
    const transfer = view.getByRole("button", { name: zhCN.createCanvas.useCanvasPrompt }) as HTMLButtonElement;
    expect(transfer.disabled).toBe(pending);
    fireEvent.click(transfer);
    expect((view.getByLabelText(zhCN.aiDraft.prompt) as HTMLInputElement).value).toBe(pending ? "服务端原说明" : "画布中的新描述");
    expect(state.saveIntent).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: zhCN.aiDraft.save }));
    if (pending) expect(state.saveIntent).not.toHaveBeenCalled();
    else expect(state.saveIntent).toHaveBeenCalledExactlyOnceWith("画布中的新描述");
    expect(state.write).not.toHaveBeenCalled();
  });
}


it("tapping outside the open material tools collapses them without submitting or losing text", () => {
  state.status = "authenticated"; state.binding = "synthetic-session-account-A";
  const view = render(<CreateScreen onComplete={vi.fn()} onOpenAccount={vi.fn()} />);
  fireEvent.change(view.getByLabelText("创作描述"), { target: { value: "保留输入" } });
  fireEvent.click(view.getByRole("button", { name: zhCN.createComposer.expand }));
  expect(view.getByRole("button", { name: zhCN.createComposer.ip })).toBeDefined();
  fireEvent.click(view.getAllByRole("button", { name: zhCN.createComposer.collapse }).at(-1)!);
  expect(view.queryByRole("button", { name: zhCN.createComposer.ip })).toBeNull();
  expect((view.getByLabelText("创作描述") as HTMLInputElement).value).toBe("保留输入");
});
