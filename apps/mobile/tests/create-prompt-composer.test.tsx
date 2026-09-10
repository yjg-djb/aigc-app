import { useState, type ComponentProps } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { nativeEvents } from "./native-test-boundary";
import { zhCN } from "../src/shared/messages/zh-CN";

const native = vi.hoisted(() => { vi.stubGlobal("require", () => 1); return { dismiss: vi.fn() }; });
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("react-native", async original => {
  const boundary = await original<typeof import("./native-test-boundary")>();
  return { ...boundary, Keyboard: { ...boundary.Keyboard, dismiss: native.dismiss },
    Pressable: ({ accessibilityLabel, accessibilityState, onPress, children, disabled }: ComponentProps<typeof import("react-native").Pressable>) =>
      <button aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded} disabled={disabled} onClick={() => onPress?.({} as never)}>{typeof children === "function" ? children({ pressed: false }) : children}</button>,
    TextInput: ({ accessibilityLabel, accessibilityHint, value, onChangeText, onFocus, onSubmitEditing, maxLength, returnKeyType, submitBehavior }: ComponentProps<typeof import("react-native").TextInput>) =>
      <textarea aria-label={accessibilityLabel} aria-description={accessibilityHint} value={value} maxLength={maxLength}
        data-return-key={returnKeyType} data-submit-behavior={submitBehavior} onChange={event => onChangeText?.(event.target.value)}
        onFocus={() => onFocus?.({} as never)} onKeyDown={event => { if (event.key === "Enter") onSubmitEditing?.({} as never); }} />,
  };
});
import { CreatePromptComposer } from "../src/features/create/CreatePromptComposer";

const copy = zhCN.createComposer;
function setup(overrides: Partial<ComponentProps<typeof CreatePromptComposer>> = {}) {
  const callbacks = { onSubmit: vi.fn(), onFocus: vi.fn(), onVoice: vi.fn(), onIP: vi.fn(), onReference: vi.fn(), onClearQuote: vi.fn(), onClearReference: vi.fn() };
  function Harness({ generating = false }: { generating?: boolean }) {
    const [prompt, setPrompt] = useState(overrides.prompt ?? "");
    return <CreatePromptComposer referenceName="" generating={generating} {...callbacks} {...overrides} prompt={prompt} onChange={setPrompt} />;
  }
  return { ...render(<Harness />), callbacks, Harness };
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("keeps only voice/input/plus in the row and opens only image and IP tools without a keyboard or generation", () => {
  const view = setup({ prompt: "保留我的描述" });
  expect(view.getAllByRole("button")).toHaveLength(2);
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
});

it("voice dismisses the keyboard and calls the existing entry without focusing text or submitting", () => {
  const view = setup();
  fireEvent.click(view.getByRole("button", { name: copy.expand }));
  fireEvent.click(view.getByRole("button", { name: copy.voiceInput }));
  expect(view.callbacks.onVoice).toHaveBeenCalledOnce();
  expect(native.dismiss).toHaveBeenCalledTimes(2);
  expect(view.callbacks.onFocus).not.toHaveBeenCalled();
  expect(view.callbacks.onSubmit).not.toHaveBeenCalled();
  expect(view.queryByText(copy.ip)).toBeNull();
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
  fireEvent.change(input, { target: { value: "调整为冰川蓝" } }); fireEvent.keyDown(input, { key: "Enter" });
  expect(view.callbacks.onSubmit).toHaveBeenCalledOnce();
  view.rerender(<view.Harness generating />);
  expect(view.getByTestId("composer-generation-spinner")).toBeDefined();
  fireEvent.keyDown(input, { key: "Enter" }); expect(view.callbacks.onSubmit).toHaveBeenCalledOnce();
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
