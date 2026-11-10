import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TextInput, TextInputSelectionChangeEvent } from "react-native";
import { Platform } from "./native-test-boundary";
import { useAndroidPromptCaret } from "../src/features/create/useAndroidPromptCaret";

beforeEach(() => { Platform.OS = "android"; vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); Platform.OS = "ios"; });

function setup(initialText = "") {
  const native = { text: initialText, focused: false, range: { start: -1, end: -1 } };
  const commands: string[] = [];
  const setSelection = vi.fn((start: number, end: number) => {
    commands.push("selection"); native.range = { start, end };
  });
  const ref = { current: {
    isFocused: () => native.focused,
    focus: () => { commands.push("focus"); native.focused = true; },
    setSelection,
  } as TextInput };
  const view = renderHook(({ text, editable }) => useAndroidPromptCaret(ref, text, editable), {
    initialProps: { text: initialText, editable: true },
  });
  const report = (start: number, end = start) => {
    native.range = { start, end };
    view.result.current.selectionChange({ nativeEvent: { selection: { start, end } } } as TextInputSelectionChangeEvent);
  };
  const focus = () => { native.focused = true; view.result.current.focus(); };
  const text = (next: string) => {
    native.text = next; view.result.current.changeText(next);
    view.rerender({ text: next, editable: true });
  };
  // Selection-only editor boundary: an invalid insertion point cannot delete. This is
  // a lifecycle contract test, not an emulation or acceptance test of an OEM keyboard.
  const backspace = () => {
    const { start, end } = native.range;
    if (start < 0 || end < 0) return;
    const from = start === end ? Math.max(0, start - 1) : start;
    text(native.text.slice(0, from) + native.text.slice(end)); report(from);
  };
  return { ...view, native, commands, setSelection, focus, report, text, backspace };
}
const settle = () => act(() => vi.advanceTimersByTime(32));

it("initializes a directly focused empty input and recovers invalid selection so Backspace needs no second tap", () => {
  const view = setup();
  act(view.focus); settle();
  expect(view.native.range).toEqual({ start: 0, end: 0 });
  act(() => { view.text("戒指刻字"); view.report(4); });
  act(() => { view.report(-1); view.backspace(); });
  expect(view.native.text).toBe("戒指刻字");
  settle(); act(view.backspace);
  expect(view.native.text).toBe("戒指刻");
  expect(view.commands.filter(command => command === "focus")).toHaveLength(0);
});

it("establishes a saved draft's insertion point before programmatic focus opens the keyboard", () => {
  const view = setup("保留草稿");
  act(() => { view.result.current.focusFromField(); view.result.current.focus(); });
  expect(view.commands).toEqual(["selection", "focus"]);
  expect(view.native.range).toEqual({ start: 4, end: 4 });
  act(view.backspace);
  expect(view.native.text).toBe("保留草");
});

it("restores the same draft's last native selection on an outer-field tap without replacing text", () => {
  const view = setup("保留草稿");
  act(() => { view.focus(); view.report(1, 3); view.native.focused = false; view.result.current.blur(); });
  act(() => { view.result.current.focusFromField(); view.result.current.focus(); });
  expect(view.native.range).toEqual({ start: 1, end: 3 });
  act(view.backspace);
  expect(view.native.text).toBe("保稿");
});

it("keeps a nonempty native tap at the beginning even when the initial 0,0 event is omitted", () => {
  const view = setup("保留草稿"); view.native.range = { start: 0, end: 0 };
  act(view.focus); settle();
  expect(view.setSelection).not.toHaveBeenCalled();
  expect(view.native.range.start).toBe(0);
});

it("lets the final native touch position win over intermediate invalid selection", () => {
  const view = setup("保留草稿");
  act(() => { view.focus(); view.report(-1); view.report(1, 2); }); settle();
  expect(view.setSelection).not.toHaveBeenCalled();
  act(view.backspace); expect(view.native.text).toBe("保草稿");
});

it("does not apply old repair after typing or IME composition changes text", () => {
  const view = setup("戒指");
  act(() => { view.focus(); view.report(-1); view.text("戒指ke"); view.report(4); }); settle();
  expect(view.setSelection).not.toHaveBeenCalled();
  act(() => { view.text("戒指刻"); view.report(3); }); settle();
  expect(view.native.text).toBe("戒指刻");
  expect(view.setSelection).not.toHaveBeenCalled();
});

it("drops remembered selection when an external draft replaces the text", () => {
  const view = setup("原来的长草稿");
  act(() => { view.focus(); view.report(6); view.native.focused = false; view.result.current.blur(); });
  view.native.text = "新稿"; view.rerender({ text: "新稿", editable: true });
  act(() => view.result.current.focusFromField());
  expect(view.native.range).toEqual({ start: 2, end: 2 });
});

it.each(["blur", "locked", "unmount", "tools"] as const)("cancels stale selection repair on %s", action => {
  const view = setup("保留草稿");
  act(() => { view.focus(); view.report(-1); });
  if (action === "blur") act(() => { view.native.focused = false; view.result.current.blur(); });
  else if (action === "locked") view.rerender({ text: "保留草稿", editable: false });
  else if (action === "tools") act(() => view.result.current.cancel());
  else view.unmount();
  settle(); expect(view.setSelection).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("does not alter iOS selection", () => {
  Platform.OS = "ios"; const view = setup();
  act(() => { view.result.current.focusFromField(); view.focus(); view.report(-1); }); settle();
  expect(view.commands).toEqual(["focus"]);
});

it("attempts repair only once per invalid episode and accepts a later valid native selection", () => {
  const view = setup("保留草稿");
  act(() => { view.focus(); view.report(-1); }); settle();
  act(() => view.report(-1)); settle();
  expect(view.setSelection).toHaveBeenCalledTimes(1);
  act(() => { view.report(2); view.report(-1); }); settle();
  expect(view.setSelection).toHaveBeenCalledTimes(2);
  expect(view.native.range).toEqual({ start: 2, end: 2 });
});
