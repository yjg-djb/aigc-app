import { forwardRef, useImperativeHandle, useRef, useState, type ComponentProps } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { nativeEvents, Platform } from "./native-test-boundary";
import { zhCN } from "../src/shared/messages/zh-CN";
import { colors } from "../src/shared/theme/tokens";

const native = vi.hoisted(() => { vi.stubGlobal("require", () => 1); return { dismiss: vi.fn(), fontScale: 1, measure: null as null | ((event: { nativeEvent: { lines: { y: number; height: number }[] } }) => void), inputStyle: {} as Record<string, unknown>, scrollEnabled: false, touchField: null as null | ((drag?: boolean) => void), touch: null as null | { start: (y: number) => void; move: (y: number) => void; end: () => void }, softKeyboard: false, measurementIgnoresTouches: false, inputPointerEvents: undefined as string | undefined, inputCollapsable: undefined as boolean | undefined, editable: true as boolean | undefined, field: null as null | { collapsable?: boolean; claims: () => unknown; yields: () => unknown } }; });
const caret = vi.hoisted(() => ({ commands: vi.fn(), color: undefined as unknown, hidden: undefined as boolean | undefined, selection: undefined as { start: number; end?: number } | undefined }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("react-native", async original => {
  const boundary = await original<typeof import("./native-test-boundary")>();
  return { ...boundary,
    View: ({ children, onTouchStart, onTouchMove, onTouchEnd, pointerEvents, style, accessibilityElementsHidden, collapsable, onStartShouldSetResponder, onResponderTerminationRequest }: ComponentProps<typeof import("react-native").View>) => {
      // The input container: flex and minWidth like the field, but no touch handlers and no row direction.
      if (!onTouchEnd && style && !Array.isArray(style) && typeof style === "object" && "minWidth" in style && "flex" in style && !("flexDirection" in style)) { native.inputPointerEvents = pointerEvents; native.inputCollapsable = collapsable; }
      if (onTouchEnd) native.field = { collapsable, claims: () => onStartShouldSetResponder?.({} as never), yields: () => onResponderTerminationRequest?.({} as never) };
      if (onTouchEnd) native.touch ={ start: y => onTouchStart?.({ nativeEvent: { pageX: 50, pageY: y } } as never), move: y => onTouchMove?.({ nativeEvent: { pageX: 50, pageY: y } } as never), end: () => onTouchEnd({} as never) };
      if (onTouchEnd) native.touchField = (drag = false) => {
        onTouchStart?.({ nativeEvent: { pageX: 50, pageY: 50 } } as never);
        if (drag) onTouchMove?.({ nativeEvent: { pageX: 50, pageY: 92 } } as never);
        onTouchEnd({} as never);
      };
      if (pointerEvents === "none" && accessibilityElementsHidden) native.measurementIgnoresTouches = true;
      return <div>{children}</div>;
    },
    useWindowDimensions: () => ({ width: 375, height: 812, fontScale: native.fontScale }),
    Text: ({ children, onTextLayout, accessible }: ComponentProps<typeof import("react-native").Text>) => {
      if (onTextLayout) native.measure = onTextLayout as typeof native.measure;
      return <span aria-hidden={accessible === false}>{children}</span>;
    }, Keyboard: { ...boundary.Keyboard, dismiss: native.dismiss },
    Pressable: ({ accessibilityLabel, accessibilityState, onPress, children, disabled }: ComponentProps<typeof import("react-native").Pressable>) =>
      <button aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded} disabled={disabled} onClick={() => onPress?.({} as never)}>{typeof children === "function" ? children({ pressed: false }) : children}</button>,
    TextInput: forwardRef<import("react-native").TextInput, ComponentProps<typeof import("react-native").TextInput>>(({ showSoftInputOnFocus, editable, accessibilityLabel, accessibilityHint, value, onChangeText, onFocus, onBlur, onSubmitEditing, maxLength, returnKeyType, submitBehavior, style, scrollEnabled, cursorColor, caretHidden, selection }, ref) => {
      const element = useRef<HTMLTextAreaElement>(null);
      useImperativeHandle(ref, () => ({ focus: () => element.current?.focus(), blur: () => element.current?.blur(), isFocused: () => document.activeElement === element.current, setSelection: (start: number, end: number) => { caret.commands(start, end); element.current?.setSelectionRange(start, end); } }) as import("react-native").TextInput);
      native.softKeyboard = showSoftInputOnFocus === true; native.editable = editable;
      caret.color = cursorColor; caret.hidden = caretHidden; caret.selection = selection;
      return (native.inputStyle = Object.assign({}, ...[style].flat(Infinity)), native.scrollEnabled = scrollEnabled === true, <textarea ref={element} aria-label={accessibilityLabel} aria-description={accessibilityHint} value={value} maxLength={maxLength}
        data-return-key={returnKeyType} data-submit-behavior={submitBehavior} onChange={event => onChangeText?.(event.target.value)}
        onFocus={() => onFocus?.({} as never)} onBlur={() => onBlur?.({} as never)} onKeyDown={event => { if (event.key === "Enter") onSubmitEditing?.({} as never); }} />);
    }),
  };
});
import { CreatePromptComposer } from "../src/features/create/CreatePromptComposer";

const copy = zhCN.createComposer;
function setup(overrides: Partial<ComponentProps<typeof CreatePromptComposer>> = {}) {
  const callbacks = { onSubmit: vi.fn(), onFocus: vi.fn(), onIP: vi.fn(), onReference: vi.fn(), onClearQuote: vi.fn(), onClearReference: vi.fn() };
  function Harness({ generating = false }: { generating?: boolean }) {
    const [prompt, setPrompt] = useState(overrides.prompt ?? "");
    return <CreatePromptComposer referenceName="" generating={generating} {...callbacks} {...overrides} prompt={prompt} onChange={setPrompt} />;
  }
  return { ...render(<Harness />), callbacks, Harness };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); native.fontScale = 1; Platform.OS = "ios"; });

it("keeps only input/plus when empty, reveals inline send when typing, and opens only image and IP tools without a keyboard or generation", () => {
  const emptyView = setup({ prompt: "" });
  expect(emptyView.getAllByRole("button")).toHaveLength(1);
  expect(emptyView.queryByRole("button", { name: "发送" })).toBeNull();
  cleanup();
  const view = setup({ prompt: "保留我的描述" });
  expect(view.getAllByRole("button")).toHaveLength(2);
  expect(view.getByRole("button", { name: "发送" })).toBeDefined();
  expect(view.queryByRole("button", { name: copy.voiceInput })).toBeNull();
  expect(view.queryByRole("button", { name: copy.addReference })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.expand }));
  expect(native.dismiss).toHaveBeenCalledOnce();
  expect(view.getByRole("button", { name: copy.collapse }).getAttribute("aria-expanded")).toBe("true");
  expect(view.getByRole("button", { name: copy.addReference })).toBeDefined();
  expect(view.getByRole("button", { name: copy.ip })).toBeDefined();
  expect(view.getAllByRole("button")).toHaveLength(4);
  fireEvent.click(view.getByRole("button", { name: copy.collapse }));
  expect(view.queryByText(copy.ip)).toBeNull();
  expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("保留我的描述");
  expect(view.callbacks.onSubmit).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "发送" }));
  expect(view.callbacks.onSubmit).toHaveBeenCalledOnce();
});

it("a long press on the unfocused field holds to talk: slide reports travel, release ends it, and nothing is focused or submitted", () => {
  vi.useFakeTimers();
  try {
    const voiceHold = { begin: vi.fn(), move: vi.fn(), release: vi.fn() };
    const view = setup({ voiceHold });
    act(() => { native.touch!.start(600); vi.advanceTimersByTime(299); });
    expect(voiceHold.begin).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(voiceHold.begin).toHaveBeenCalledOnce();
    expect(native.dismiss).toHaveBeenCalledOnce();
    act(() => native.touch!.move(510));
    expect(voiceHold.move).toHaveBeenLastCalledWith(-90, 510);  // Travel, plus the finger's window y for the panel boundary.
    act(() => native.touch!.end());
    expect(voiceHold.release).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(view.getByRole("textbox"));
    expect(view.callbacks.onFocus).not.toHaveBeenCalled();
    expect(view.callbacks.onSubmit).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("a quick tap still focuses the field, a drag is not a long press, and a focused field keeps normal text gestures", () => {
  vi.useFakeTimers();
  try {
    const voiceHold = { begin: vi.fn(), move: vi.fn(), release: vi.fn() };
    const view = setup({ voiceHold }), input = view.getByRole("textbox");
    act(() => { native.touch!.start(600); native.touch!.move(560); vi.advanceTimersByTime(500); native.touch!.end(); });
    expect(voiceHold.begin).not.toHaveBeenCalled();
    act(() => { native.touch!.start(600); vi.advanceTimersByTime(100); native.touch!.end(); });
    expect(document.activeElement).toBe(input);
    expect(voiceHold.release).not.toHaveBeenCalled();
    act(() => { native.touch!.start(600); vi.advanceTimersByTime(500); native.touch!.end(); });
    expect(voiceHold.begin).not.toHaveBeenCalled();  // Focused: long press selects or pastes instead.
  } finally { vi.useRealTimers(); }
});

it("the field view is never flattened and owns the unfocused touch, so a tap reaches it on device (iOS 29, 2026-11-04)", () => {
  const voiceHold = { begin: vi.fn(), move: vi.fn(), release: vi.fn() };
  const view = setup({ voiceHold });
  expect(native.field?.collapsable).toBe(false);
  expect(native.field?.claims()).toBe(true);
  expect(native.field?.yields()).toBe(false);
  fireEvent.focus(view.getByRole("textbox"));
  expect(native.field?.claims()).toBe(false);  // Focused: the text input keeps its own selection and paste gestures.
});

it("iOS keeps the unfocused input container interactive (box-only, never none), so a tap can raise the keyboard (iOS 31, 2026-11-09)", () => {
  const view = setup({ voiceHold: { begin: vi.fn(), move: vi.fn(), release: vi.fn() } });
  expect(native.inputPointerEvents).toBe("box-only");  // "none" turned off UIKit interaction and focus() could not take.
  expect(native.inputCollapsable).toBe(false);
  act(() => native.touchField?.());
  expect(document.activeElement).toBe(view.getByRole("textbox"));
  expect(native.inputPointerEvents).toBe("auto");
  // Root cause (iOS 29-32): focusing turned the container into a plain "auto" view that Fabric flattens in the same
  // commit, which removed the text view and dropped its keyboard. It must stay a fixed native view when focused.
  expect(native.inputCollapsable).toBe(false);
});

it("while a hold is talking the input is not editable, and it is editable again after release", () => {
  vi.useFakeTimers();
  try {
    const voiceHold = { begin: vi.fn(), move: vi.fn(), release: vi.fn() };
    setup({ voiceHold });
    expect(native.editable).toBe(true);
    act(() => { native.touch!.start(600); vi.advanceTimersByTime(300); });
    expect(voiceHold.begin).toHaveBeenCalledOnce();
    expect(native.editable).toBe(false);  // The platform's own long press cannot focus it or open the paste menu.
    act(() => native.touch!.end());
    expect(native.editable).toBe(true);
  } finally { vi.useRealTimers(); }
});

it("Android: the tap goes to the native input (the field does not claim it); a tap on the padding still focuses it (build 23)", () => {
  Platform.OS = "android";
  vi.useFakeTimers();
  try {
    const voiceHold = { begin: vi.fn(), move: vi.fn(), release: vi.fn() };
    const view = setup({ voiceHold });
    expect(native.inputPointerEvents).toBe("auto");
    expect(native.field?.claims()).toBe(false);
    act(() => { native.touch!.start(600); vi.advanceTimersByTime(100); native.touch!.end(); vi.advanceTimersByTime(50); });
    expect(document.activeElement).toBe(view.getByRole("textbox"));
    expect(voiceHold.begin).not.toHaveBeenCalled();
    act(() => { (document.activeElement as HTMLElement).blur(); fireEvent.blur(view.getByRole("textbox")); });
    act(() => { native.touch!.start(600); vi.advanceTimersByTime(300); });
    expect(voiceHold.begin).toHaveBeenCalledOnce();  // The hold still works from the bubbled touches.
    act(() => { native.touch!.end(); vi.advanceTimersByTime(50); });
    expect(voiceHold.release).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(view.getByRole("textbox"));
  } finally { vi.useRealTimers(); }
});

it("has no hold to talk while sign-in is required", () => {
  vi.useFakeTimers();
  try {
    const voiceHold = { begin: vi.fn(), move: vi.fn(), release: vi.fn() };
    setup({ voiceHold, onRequestLogin: vi.fn() });
    act(() => { native.touch!.start(600); vi.advanceTimersByTime(500); native.touch!.end(); });
    expect(voiceHold.begin).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("Android first focus establishes an empty caret without remounting or controlling nonempty text selection", () => {
  Platform.OS = "android"; vi.useFakeTimers();
  try {
    const view = setup({ voiceHold: { begin: vi.fn(), move: vi.fn(), release: vi.fn() } }), input = view.getByRole("textbox");
    const originalStyle = native.inputStyle;
    act(() => { native.touchField?.(); vi.advanceTimersByTime(50); });
    expect(document.activeElement).toBe(input); expect(view.callbacks.onFocus).toHaveBeenCalledOnce();
    expect(caret).toMatchObject({ color: colors.ink, hidden: false, selection: undefined });
    expect(caret.commands).toHaveBeenCalledWith(0, 0);
    expect(native.inputStyle).toEqual(originalStyle);
    fireEvent.change(input, { target: { value: "戒指刻字" } });
    expect(caret.selection).toBeUndefined();
    (input as HTMLTextAreaElement).setSelectionRange(2, 2);
    view.rerender(<view.Harness generating />);
    expect(view.getByRole("textbox")).toBe(input); expect(document.activeElement).toBe(input);
    expect((input as HTMLTextAreaElement).selectionStart).toBe(2); expect(caret.selection).toBeUndefined();
    expect(native.dismiss).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it.each(["blur", "tools", "unmount"] as const)("Android cancels the delayed padding focus on %s", action => {
  Platform.OS = "android"; vi.useFakeTimers();
  try {
    const view = setup(), input = view.getByRole("textbox");
    act(() => native.touchField?.());
    if (action === "blur") fireEvent.blur(input);
    else if (action === "tools") fireEvent.click(view.getByRole("button", { name: copy.expand }));
    else view.unmount();
    act(() => vi.advanceTimersByTime(100));
    expect(document.activeElement).not.toBe(input); expect(view.callbacks.onFocus).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("iOS keeps the existing native caret and selection behavior", () => {
  const view = setup(); act(() => native.touchField?.());
  expect(document.activeElement).toBe(view.getByRole("textbox"));
  expect(caret).toMatchObject({ color: undefined, hidden: undefined, selection: undefined });
  expect(caret.commands).not.toHaveBeenCalled();
});

it.each([[copy.addReference, "onReference"], [copy.ip, "onIP"]] as const)("%s keeps its own action and collapses tools", (label, action) => {
  const view = setup();
  fireEvent.click(view.getByRole("button", { name: copy.expand }));
  fireEvent.click(view.getByRole("button", { name: label }));
  expect(view.callbacks[action]).toHaveBeenCalledOnce();
  expect(view.queryByRole("button", { name: copy.collapse })).toBeNull();
  expect(view.callbacks.onSubmit).not.toHaveBeenCalled();
});

it("text focus restores the previous keyboard flow; the keyboard send action rejects blank and busy submissions", () => {
  const view = setup(), input = view.getByRole("textbox");
  expect(input.getAttribute("data-return-key")).toBe("send");
  expect(input.getAttribute("data-submit-behavior")).toBe("submit");
  expect(input.getAttribute("maxlength")).toBe("240");
  fireEvent.click(view.getByRole("button", { name: copy.expand })); fireEvent.focus(input);
  expect(view.callbacks.onFocus).toHaveBeenCalledOnce();
  expect(view.queryByText(copy.ip)).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" }); expect(view.callbacks.onSubmit).not.toHaveBeenCalled();
  native.dismiss.mockClear();
  fireEvent.change(input, { target: { value: "调整为冰川蓝" } }); fireEvent.keyDown(input, { key: "Enter" });
  expect(view.callbacks.onSubmit).toHaveBeenCalledOnce();
  expect(native.dismiss).toHaveBeenCalledOnce();
  view.rerender(<view.Harness generating />);
  expect(view.queryByTestId("composer-generation-spinner")).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" }); expect(view.callbacks.onSubmit).toHaveBeenCalledOnce();
  expect(native.dismiss).toHaveBeenCalledOnce();
});

it("hardware back closes only the expanded panel and retains text and attachment removal actions", () => {
  const view = setup({ prompt: "保留输入", quotedText: "上版设计", referenceName: "我的参考.jpg" });
  fireEvent.click(view.getByRole("button", { name: copy.expand }));
  act(() => { expect(nativeEvents.back?.()).toBe(true); });
  expect(view.queryByText(copy.ip)).toBeNull();
  expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("保留输入");
  fireEvent.click(view.getByRole("button", { name: copy.clearQuote }));
  fireEvent.click(view.getByRole("button", { name: copy.clearReference }));
  expect(view.callbacks.onClearQuote).toHaveBeenCalledOnce(); expect(view.callbacks.onClearReference).toHaveBeenCalledOnce();
  expect(view.callbacks.onSubmit).not.toHaveBeenCalled();
});


it.each([1, 2])("wrapped native text grows through four lines, scrolls beyond the cap and shrinks after deletion at fontScale=%s", fontScale => {
  native.fontScale = fontScale;
  const view = setup(), input = view.getByRole("textbox");
  expect(native.inputStyle.fontSize).toBe(16);
  const firstHeight = Number(native.inputStyle.height);
  fireEvent.change(input, { target: { value: "在戒指上刻下纪念日期，再加上喜欢的特殊符号" } });
  act(() => native.measure?.({ nativeEvent: { lines: [{ y: 0, height: 24 * fontScale }, { y: 24 * fontScale, height: 24 * fontScale }] } }));
  expect(Number(native.inputStyle.height)).toBeGreaterThan(firstHeight);
  expect(native.scrollEnabled).toBe(false);
  act(() => native.measure?.({ nativeEvent: { lines: Array.from({ length: 8 }, (_, i) => ({ y: i * 24 * fontScale, height: 24 * fontScale })) } }));
  expect(native.inputStyle.height).toBe(4 * 24 * fontScale + 16); expect(native.scrollEnabled).toBe(true);
  fireEvent.change(input, { target: { value: "短句" } });
  act(() => native.measure?.({ nativeEvent: { lines: [{ y: 0, height: 24 * fontScale }] } }));
  expect(native.inputStyle.height).toBe(firstHeight); expect(native.scrollEnabled).toBe(false);
  expect(view.callbacks.onSubmit).not.toHaveBeenCalled();
});


it("a tap anywhere in the input field focuses the native input without dismissing its keyboard or remounting the draft", () => {
  const view = setup({ prompt: "保留多行草稿" }), input = view.getByRole("textbox");
  expect(native.softKeyboard).toBe(true);
  expect(native.measurementIgnoresTouches).toBe(true);
  act(() => native.touchField?.());
  expect(document.activeElement).toBe(input);
  expect(view.callbacks.onFocus).toHaveBeenCalledOnce();
  act(() => native.touchField?.());
  expect(view.callbacks.onFocus).toHaveBeenCalledOnce();
  view.rerender(<view.Harness generating />);
  expect(view.getByRole("textbox")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect((input as HTMLTextAreaElement).value).toBe("保留多行草稿");
  expect(native.dismiss).not.toHaveBeenCalled();
});

it("the signed-out field still opens login without creating or focusing a text input", () => {
  const login = vi.fn(), view = setup({ onRequestLogin: login });
  act(() => native.touchField?.());
  expect(view.queryByRole("textbox")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: zhCN.createCanvas.signInToDescribe }));
  expect(login).toHaveBeenCalledOnce();
  expect(view.callbacks.onFocus).not.toHaveBeenCalled();
});


it("does not reopen the keyboard after a drag across the field", () => {
  const view = setup();
  act(() => native.touchField?.(true));
  expect(document.activeElement).not.toBe(view.getByRole("textbox"));
  expect(view.callbacks.onFocus).not.toHaveBeenCalled();
});
it("shows attached images directly above the input, before the text field, without submitting", () => {
  const view = setup({ prompt: "加上这张图", attachments: <span data-testid="attached-image">图1</span> });
  const attached = view.getByTestId("attached-image"), input = view.getByRole("textbox");
  expect(attached.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(view.callbacks.onSubmit).not.toHaveBeenCalled();
});

it("hides the character counter until approaching the 240-character limit", () => {
  const view = setup({ prompt: "" }), input = view.getByRole("textbox");
  expect(view.queryByText(/\/240$/)).toBeNull();
  fireEvent.change(input, { target: { value: "字".repeat(179) } });
  expect(view.queryByText(/\/240$/)).toBeNull();
  fireEvent.change(input, { target: { value: "字".repeat(180) } });
  expect(view.getByText("180/240")).toBeDefined();
});
