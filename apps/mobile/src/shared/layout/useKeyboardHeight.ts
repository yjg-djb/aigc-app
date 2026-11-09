import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Keyboard, Platform, type KeyboardEvent, type LayoutChangeEvent } from "react-native";

/** iOS drives the keyboard with a private spring curve; this bezier follows it closely. */
const keyboardEasing = Easing.bezier(0.38, 0.7, 0.125, 1);
const ANDROID_LIFT_MS = 160;

/** How far a bottom composer must rise to sit on the keyboard, as a native-driven translateY (`lift`, <= 0) plus the
 * same distance as a plain number (`inset`) for padding the content that the risen composer now covers.
 *
 * iOS (iOS 29-31, 2026-11-04/09): a layout change made after keyboardWillShow trails the keyboard by a render, so the
 * composer lagged on the way up and down. The lift starts from the keyboard event itself, with the keyboard's
 * duration, on the native driver: no render in between.
 *
 * Android (builds 22-23): the modal window may or may not be resized for the keyboard (edge-to-edge windows are not).
 * Avoiding twice collapsed the comment sheet to nothing. Attach `onRootLayout` to the modal root: whatever the window
 * already gave back (its shrink) is subtracted, so the composer only rises by the part still covered. */
export function useKeyboardLift(offset = 0) {
  const [lift] = useState(() => new Animated.Value(0));
  const [inset, setInset] = useState(0);
  const [androidKeyboard, setAndroidKeyboard] = useState(0);
  const [rootHeight, setRootHeight] = useState(0);
  const restingHeight = useRef(0);
  const keyboardShown = useRef(false);

  useEffect(() => {
    const height = (event: KeyboardEvent | undefined) => {
      const value = event?.endCoordinates?.height;
      return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
    };
    if (Platform.OS === "ios") {
      const apply = (event: KeyboardEvent | undefined, visible: boolean) => {
        const keyboard = visible ? height(event) : 0;
        keyboardShown.current = keyboard > 0;
        const target = keyboard > 0 ? Math.max(0, keyboard - offset) : 0;
        const duration = event?.duration && event.duration > 0 ? event.duration : 0;
        Animated.timing(lift, { toValue: target > 0 ? -target : 0, duration, easing: keyboardEasing, useNativeDriver: true }).start();
        setInset(target);
      };
      const show = Keyboard.addListener("keyboardWillShow", event => apply(event, true));
      const change = Keyboard.addListener("keyboardWillChangeFrame", event => { if (Keyboard.isVisible()) apply(event, true); });
      const hide = Keyboard.addListener("keyboardWillHide", event => apply(event, false));
      return () => { show.remove(); change.remove(); hide.remove(); };
    }
    const show = Keyboard.addListener("keyboardDidShow", event => { keyboardShown.current = true; setAndroidKeyboard(height(event)); });
    const hide = Keyboard.addListener("keyboardDidHide", () => { keyboardShown.current = false; setAndroidKeyboard(0); });
    return () => { show.remove(); hide.remove(); };
  }, [lift, offset]);

  useEffect(() => {
    if (Platform.OS === "ios") return;
    const shrink = Math.max(0, restingHeight.current - rootHeight);
    const target = androidKeyboard > 0 ? Math.max(0, androidKeyboard - offset - shrink) : 0;
    Animated.timing(lift, { toValue: target > 0 ? -target : 0, duration: ANDROID_LIFT_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    setInset(target);
  }, [androidKeyboard, rootHeight, lift, offset]);

  /** The modal root's height; its largest keyboard-free height is the resting height (the APP is portrait only). */
  const onRootLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    if (!Number.isFinite(next) || next <= 0) return;
    if (!keyboardShown.current) restingHeight.current = Math.max(restingHeight.current, next);
    setRootHeight(next);
  }, []);

  return { lift, inset, onRootLayout };
}
