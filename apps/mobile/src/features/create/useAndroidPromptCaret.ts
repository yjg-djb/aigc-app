import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { Platform, type TextInput, type TextInputSelectionChangeEvent } from "react-native";

type Range = { start: number; end: number };

/** Focus/keyboard visibility alone do not establish Android's editable insertion point. */
export function useAndroidPromptCaret(input: RefObject<TextInput | null>, text: string, editable: boolean) {
  const enabled = Platform.OS === "android" && editable;
  const editor = useRef({ text, focused: false, invalid: false, attempted: false, range: null as Range | null });
  const frame = useRef<number | null>(null);
  const cancel = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  const changeText = useCallback((next: string) => {
    if (editor.current.text === next) return;
    cancel();
    editor.current.text = next;
    editor.current.range = null;
    editor.current.invalid = false; editor.current.attempted = false;
  }, [cancel]);
  const blur = useCallback(() => {
    cancel(); editor.current.focused = false; editor.current.invalid = false; editor.current.attempted = false;
  }, [cancel]);
  useLayoutEffect(() => { changeText(text); if (!enabled) blur(); }, [text, enabled, changeText, blur]);
  useEffect(() => cancel, [cancel]);

  const repair = useCallback(() => {
    cancel();
    if (editor.current.invalid && editor.current.attempted) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const state = editor.current;
      if (!state.focused || !input.current?.isFocused()) return;
      const range = state.range ?? { start: state.text.length, end: state.text.length };
      // RN's public command changes only selection (text=null), with native event-count protection.
      // Never rewrite text or emulate Backspace, which would interfere with IME composition.
      state.attempted = state.invalid;
      input.current.setSelection(range.start, range.end);
    });
  }, [cancel, input]);
  const focus = useCallback(() => {
    if (!enabled) return;
    const state = editor.current;
    state.focused = true;
    // The native watcher can omit a valid initial 0,0. Only initialize an empty field or
    // repair an explicitly invalid range; a nonempty native tap keeps its chosen position.
    if (!state.text || state.invalid) repair();
  }, [enabled, repair]);
  const selectionChange = useCallback((event: TextInputSelectionChangeEvent) => {
    if (!enabled) return;
    const state = editor.current;
    const { start, end } = event.nativeEvent.selection;
    if (start >= 0 && end >= start && end <= state.text.length) {
      state.range = { start, end }; state.invalid = false; state.attempted = false; cancel();
    } else {
      state.invalid = true;
      // Wait for the whole native touch/selection update: a later valid event wins.
      if (state.focused) repair();
    }
  }, [enabled, cancel, repair]);
  const focusFromField = useCallback(() => {
    const target = input.current;
    if (!target || target.isFocused() || !editable) return;
    if (enabled) {
      const state = editor.current;
      const range = state.range ?? { start: state.text.length, end: state.text.length };
      // Padding/counter taps have no native text hit position. Establish it before opening the IME.
      target.setSelection(range.start, range.end);
    }
    target.focus();
  }, [editable, enabled, input]);

  return { focus, blur, cancel, changeText, selectionChange, focusFromField };
}
