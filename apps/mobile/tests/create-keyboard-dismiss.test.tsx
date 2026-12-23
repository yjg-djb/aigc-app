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
  return {
    gestures: {} as PanResponderCallbacks,
    dismiss: vi.fn(),
    conversationProps: null as ComponentProps<typeof import("../src/features/create/CreateConversation").CreateConversation> | null,
  };
});
vi.mock("react-native", async original => {
  const boundary = await original<typeof import("./native-test-boundary")>();
  return {
    ...boundary,
    View: ({ children, testID, onTouchStart, onLayout }: {
      children?: ReactNode;
      testID?: string;
      onTouchStart?: () => void;
      onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
    }) => (
      <div
        data-testid={testID}
        onMouseDown={onTouchStart}
        onDoubleClick={() => onLayout?.({ nativeEvent: { layout: { width: 390, height: 260 } } })}
      >
        {children}
      </div>
    ),
    Pressable: ({ children, onPress, onTouchStart, disabled, accessibilityLabel, accessibilityState, testID }: {
      children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
      onPress?: () => void;
      onTouchStart?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityState?: { expanded?: boolean };
      testID?: string;
    }) => (
      <button
        data-testid={testID}
        aria-label={accessibilityLabel}
        aria-expanded={accessibilityState?.expanded}
        disabled={Boolean(disabled)}
        onMouseDown={onTouchStart}
        onClick={onPress}
      >
        {typeof children === "function" ? children({ pressed: false }) : children}
      </button>
    ),
    PanResponder: { create: (callbacks: PanResponderCallbacks) => {
      // Keyboard dismissal uses capture only. The canvas also registers a bubbling swipe handler.
      if (callbacks.onMoveShouldSetPanResponderCapture && !callbacks.onMoveShouldSetPanResponder) native.gestures = callbacks;
      return { panHandlers: {} };
    } },
    Keyboard: { ...boundary.Keyboard, isVisible: () => boundary.Keyboard.visible, dismiss: () => { native.dismiss(); boundary.emitKeyboard(false); } },
  };
});
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({ status: "authenticated", sessionBinding: "synthetic-create-A" }) }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid/api" } }));
vi.mock("../src/features/create/ConnectedCreateScreen", () => ({ ConnectedCreateScreen: () => null }));
vi.mock("../src/features/create/useShopTemplates", async () => { const { testShopCatalog } = await import("./shop-template-fixtures"); return { useShopTemplates: () => testShopCatalog }; });
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/ui/AppModal", async original => ({ ...await original<object>(), AppModal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => visible ? <section role="dialog">{children}</section> : null }));
vi.mock("../src/features/create/CreateCanvasPreview", () => ({
  CreateCanvasPreview: ({ editing, width, height, onTouchStart, children }: {
    editing: boolean; width: number; height: number; onTouchStart?: () => void; children?: ReactNode;
  }) => (
    <div data-testid="preview" data-editing={editing} data-width={width} data-height={height} onMouseDown={onTouchStart}>
      {children}
    </div>
  ),
}));
vi.mock("../src/features/create/CreateConversation", () => ({
  createConcepts: [],
  CreateConversation: (props: ComponentProps<typeof import("../src/features/create/CreateConversation").CreateConversation>) => {
    native.conversationProps = props;
    return (
      <>
        <p>{props.designerName}</p>
        {!props.renderComposerExternally ? (
          <textarea aria-label="创作描述" value={props.prompt} onFocus={() => emitKeyboard(true)} onChange={e => props.onPromptChange(e.target.value)} />
        ) : null}
        <button onClick={props.onReference}>参考图</button>
      </>
    );
  },
}));
vi.mock("../src/features/create/CreatePromptComposer", () => ({
  CreatePromptComposer: (props: ComponentProps<typeof import("../src/features/create/CreatePromptComposer").CreatePromptComposer>) => (
    <textarea aria-label="创作描述" value={props.prompt} onFocus={() => { props.onFocus?.(); emitKeyboard(true); }} onChange={e => props.onChange(e.target.value)} />
  ),
}));
import { CreateScreen } from "../src/features/create/CreateScreen";

afterEach(() => { cleanup(); emitKeyboard(false); native.conversationProps = null; vi.clearAllMocks(); });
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

it("keeps canvas controls and AI 设计师 visible while composing, and tapping above composer dismisses without clearing draft", () => {
  const view = render(screen()), input = view.getByRole("textbox", { name: "创作描述" });
  const initialWidth = view.getByTestId("preview").getAttribute("data-width");
  const initialHeight = view.getByTestId("preview").getAttribute("data-height");

  fireEvent.focus(input); fireEvent.change(input, { target: { value: "保留版型，调整配色" } });
  expect(view.getByTestId("preview").getAttribute("data-editing")).toBe("true");
  expect(view.getByTestId("preview").getAttribute("data-width")).toBe(initialWidth);
  expect(view.getByTestId("preview").getAttribute("data-height")).toBe(initialHeight);
  expect(view.getByText("AI 设计师")).toBeDefined();
  expect(view.getByRole("button", { name: "切换模板" })).toBeDefined();
  expect(view.getByRole("button", { name: "创作草稿" })).toBeDefined();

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

it("increments specDismissSignal when touching the canvas hero above the conversation", () => {
  const view = render(screen());
  expect(native.conversationProps?.specDismissSignal).toBe(0);
  fireEvent.mouseDown(view.getByTestId("preview"));
  expect(native.conversationProps?.specDismissSignal).toBe(1);
});

it("real CreateConversation keeps AI 设计师 and chat visible while composing, collapses spec vault on outside tap/signal, and places 换一批 below prompts", async () => {
  const { CreateConversation: RealCreateConversation } = await vi.importActual<typeof import("../src/features/create/CreateConversation")>("../src/features/create/CreateConversation");
  const onPromptChange = vi.fn();
  const baseProps: ComponentProps<typeof RealCreateConversation> = {
    designerName: "AI 设计师",
    designerAvatar: 1,
    designerRole: "产品设计师",
    prompt: "",
    items: [],
    quickStarts: ["灵感一", "灵感二", "灵感三"],
    selectedConceptId: "",
    appliedItemId: "",
    referenceName: "",
    generating: false,
    stageLabel: "",
    specVault: {
      productKind: "手机壳",
      title: "磨砂防摔手机壳",
      summary: "iPhone 16 Pro · 透明磨砂",
      chips: ["iPhone 16 Pro", "透明磨砂"],
      priceText: "¥59",
      hasSpecs: true,
      onOpenSheet: vi.fn(),
    },
    onEditDesigner: vi.fn(),
    onPromptChange,
    onSubmit: vi.fn(),
    onSelectConcept: vi.fn(),
    onApply: vi.fn(),
    onReference: vi.fn(),
    onClearReference: vi.fn(),
    onIP: vi.fn(),
  };

  const view = render(<RealCreateConversation {...baseProps} />);

  // 换一批 sits after the last quick-start prompt in DOM order
  const promptTwo = view.getByText("灵感二");
  const shuffle = view.getByText("换一批");
  expect(promptTwo.compareDocumentPosition(shuffle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  // Open spec capsule
  const pill = view.getByTestId("spec-vault-button");
  expect(pill.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(pill);
  expect(pill.getAttribute("aria-expanded")).toBe("true");
  expect(view.getByTestId("spec-vault-popover")).toBeDefined();

  // Tapping outside on a quick prompt auto-collapses spec card AND still delivers the tap on the first click
  const firstPromptButton = view.getByRole("button", { name: "灵感一" });
  fireEvent.mouseDown(firstPromptButton);
  fireEvent.click(firstPromptButton);
  expect(view.queryByTestId("spec-vault-popover")).toBeNull();
  expect(onPromptChange).toHaveBeenCalledWith("灵感一");

  // Re-open spec capsule and verify specDismissSignal collapses it
  fireEvent.click(pill);
  expect(view.getByTestId("spec-vault-popover")).toBeDefined();
  view.rerender(<RealCreateConversation {...baseProps} specDismissSignal={1} />);
  expect(view.queryByTestId("spec-vault-popover")).toBeNull();

  // Re-open spec capsule and open keyboard (composing=true): AI 设计师 and conversation stay visible while spec collapses
  fireEvent.click(pill);
  expect(view.getByTestId("spec-vault-popover")).toBeDefined();
  view.rerender(
    <RealCreateConversation
      {...baseProps}
      specDismissSignal={1}
      composing
      composerBottomOffset={40}
      items={[{ id: "m1", role: "assistant", kind: "text", content: "当前方案已就绪" }]}
    />,
  );
  expect(view.queryByTestId("spec-vault-popover")).toBeNull();
  expect(view.getByText("AI 设计师")).toBeDefined();
  expect(view.getByText("当前方案已就绪")).toBeDefined();
});
