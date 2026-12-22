vi.mock("../src/platform/media/materials/albumPicker", () => ({ pickAlbumFile: vi.fn(async () => null) }));
vi.mock("../src/platform/network/materialFileUpload", () => ({ uploadMaterialFile: vi.fn() }));
vi.mock("../src/features/create/useCreateViews", () => ({ useCreateViews: (template: { image: unknown }) => ({ count: 1, index: 0, source: template.image, loading: false, error: false, select: vi.fn(), retry: vi.fn() }) }));
import type { ReactNode, ComponentProps } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PanResponderCallbacks } from "react-native";
import { emitKeyboard } from "./native-test-boundary";

const native = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return { gestures: {} as PanResponderCallbacks, dismiss: vi.fn() };
});
vi.mock("react-native", async original => {
  const boundary = await original<typeof import("./native-test-boundary")>();
  return {
  ...boundary,
  PanResponder: { create: (callbacks: PanResponderCallbacks) => {
    // Keyboard dismissal uses capture only. The canvas also registers a bubbling swipe handler.
    if (callbacks.onMoveShouldSetPanResponderCapture && !callbacks.onMoveShouldSetPanResponder) native.gestures = callbacks;
    return { panHandlers: {} };
  } },
  Keyboard: { ...boundary.Keyboard, isVisible: () => boundary.Keyboard.visible, dismiss: () => { native.dismiss(); boundary.emitKeyboard(false); } },
}; });
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({ status: "authenticated", sessionBinding: "synthetic-create-A" }) }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid/api" } }));
vi.mock("../src/features/create/ConnectedCreateScreen", () => ({ ConnectedCreateScreen: () => null }));
vi.mock("../src/features/create/useShopTemplates", async () => { const { testShopCatalog } = await import("./shop-template-fixtures"); return { useShopTemplates: () => testShopCatalog }; });
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/ui/AppModal", async original => ({ ...await original<object>(), AppModal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => visible ? <section role="dialog">{children}</section> : null }));
vi.mock("../src/features/create/CreateCanvasPreview", () => ({ CreateCanvasPreview: ({ editing, children }: { editing: boolean; children?: ReactNode }) => <div data-testid="preview" data-editing={editing}>{children}</div> }));
vi.mock("../src/features/create/CreateConversation", () => ({ createConcepts: [],
  CreateConversation: ({ prompt, onPromptChange, composing, onReference }: ComponentProps<typeof import("../src/features/create/CreateConversation").CreateConversation>) => <>
    {!composing && <p>AI 设计师</p>}
    <textarea aria-label="创作描述" value={prompt} onFocus={() => emitKeyboard(true)} onChange={e => onPromptChange(e.target.value)} />
    <button onClick={onReference}>参考图</button>
  </>,
}));
import { CreateScreen } from "../src/features/create/CreateScreen";

afterEach(() => { cleanup(); emitKeyboard(false); vi.clearAllMocks(); });
const screen = () => <CreateScreen onComplete={vi.fn()} onOpenAccount={vi.fn()} />;
function drag(dx: number, dy: number, touches = 1) {
  const event = {} as Parameters<NonNullable<PanResponderCallbacks["onMoveShouldSetPanResponderCapture"]>>[0];
  const gesture = { dx, dy, numberActiveTouches: touches } as Parameters<NonNullable<PanResponderCallbacks["onMoveShouldSetPanResponderCapture"]>>[1];
  let accepted = false;
  act(() => {
    accepted = native.gestures.onMoveShouldSetPanResponderCapture?.(event, gesture) ?? false;
    if (accepted) native.gestures.onPanResponderGrant?.(event, gesture);
  });
  return accepted;
}

it("tapping above the composer restores the canvas and conversation without clearing the draft", () => {
  const view = render(screen()), input = view.getByRole("textbox", { name: "创作描述" });
  fireEvent.focus(input); fireEvent.change(input, { target: { value: "保留版型，调整配色" } });
  expect(view.getByTestId("preview").getAttribute("data-editing")).toBe("true");
  expect(view.queryByText("AI 设计师")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "收起键盘，返回创作" }));
  expect(native.dismiss).toHaveBeenCalledOnce();
  expect(view.getByTestId("preview").getAttribute("data-editing")).toBe("false");
  expect(view.getByText("AI 设计师")).toBeDefined();
  expect((input as HTMLTextAreaElement).value).toBe("保留版型，调整配色");
  expect(view.queryByRole("button", { name: "收起键盘，返回创作" })).toBeNull();
});

it("dismisses on a downward app gesture without stealing taps, small movements, text selection or multiple touches", () => {
  const view = render(screen()), input = view.getByRole("textbox", { name: "创作描述" });
  expect(drag(0, 60)).toBe(false);
  fireEvent.focus(input); fireEvent.change(input, { target: { value: "草稿保留" } });
  for (const [dx, dy, touches] of [[0, 8, 1], [50, 25, 1], [0, -60, 1], [0, 60, 2]]) expect(drag(dx!, dy!, touches)).toBe(false);
  fireEvent.click(input); expect(native.dismiss).not.toHaveBeenCalled();
  expect(drag(3, 42)).toBe(true); expect(native.dismiss).toHaveBeenCalledOnce();
  expect((input as HTMLTextAreaElement).value).toBe("草稿保留");
  expect(view.getByText("AI 设计师")).toBeDefined();
});
