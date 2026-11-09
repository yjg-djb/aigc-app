import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Dimensions, Easing, Keyboard, Platform, StatusBar, type KeyboardEvent, type LayoutChangeEvent, type View } from "react-native";

/** iOS drives the keyboard with a private spring curve; this bezier follows it closely. */
const keyboardEasing = Easing.bezier(0.38, 0.7, 0.125, 1);
const ANDROID_LIFT_MS = 160;

type AndroidKeyboard = { height: number; top: number | null };

function keyboardHeight(event: KeyboardEvent | undefined) {
  const value = event?.endCoordinates?.height;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
/** Android reports the keyboard's top edge in screen coordinates (the activity's visible frame bottom). */
function keyboardTop(event: KeyboardEvent | undefined) {
  const value = event?.endCoordinates?.screenY;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}
/** The bottom system bar Android leaves out of the reported keyboard height (`ime - systemBars.bottom` in RN 0.86),
 * estimated from the window metrics; 0 when they do not show it. */
function androidBottomBar() {
  const screen = Dimensions.get("screen").height, window = Dimensions.get("window").height;
  const bar = screen - window - (StatusBar.currentHeight ?? 0);
  return Number.isFinite(bar) && bar > 0 ? bar : 0;
}

/** How far a bottom composer must rise to sit on the keyboard, as a native-driven translateY (`lift`, <= 0) plus the
 * same distance as a plain number (`inset`) for padding the content that the risen composer now covers.
 *
 * iOS (iOS 29-31, 2026-11-04/09): a layout change made after keyboardWillShow trails the keyboard by a render, so the
 * composer lagged on the way up and down. The lift starts from the keyboard event itself, with the keyboard's
 * duration, on the native driver: no render in between.
 *
 * Android: the modal window may or may not be resized for the keyboard (edge-to-edge windows are not), and the modal
 * draws to the bottom of the screen, behind the navigation bar, which the reported keyboard height leaves out: in
 * build 24 the composer stayed half under the keyboard. Attach `rootRef` and `onRootLayout` to the modal root. The
 * lift is the larger of (a) the root's bottom minus the keyboard's top edge, both on screen, and (b) the reported
 * height plus the navigation bar, less what the window already gave back (its shrink). A resized window needs no lift. */
export function useKeyboardLift(offset = 0) {
  const [lift] = useState(() => new Animated.Value(0));
  const [inset, setInset] = useState(0);
  const [androidKeyboard, setAndroidKeyboard] = useState<AndroidKeyboard>({ height: 0, top: null });
  const [root, setRoot] = useState({ height: 0, bottom: 0 });
  const rootRef = useRef<View>(null);
  const restingHeight = useRef(0);
  const keyboardShown = useRef(false);

  useEffect(() => {
    if (Platform.OS === "ios") {
      const apply = (event: KeyboardEvent | undefined, visible: boolean) => {
        const keyboard = visible ? keyboardHeight(event) : 0;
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
    const show = Keyboard.addListener("keyboardDidShow", event => { keyboardShown.current = true; setAndroidKeyboard({ height: keyboardHeight(event), top: keyboardTop(event) }); });
    const hide = Keyboard.addListener("keyboardDidHide", () => { keyboardShown.current = false; setAndroidKeyboard({ height: 0, top: null }); });
    return () => { show.remove(); hide.remove(); };
  }, [lift, offset]);

  useEffect(() => {
    if (Platform.OS === "ios") return;
    let target = 0;
    if (androidKeyboard.height > 0) {
      const shrink = Math.max(0, restingHeight.current - root.height);
      const byHeight = androidKeyboard.height + androidBottomBar() - shrink;
      const byEdge = androidKeyboard.top !== null && root.bottom > 0 ? root.bottom - androidKeyboard.top : 0;
      target = Math.max(0, Math.round(Math.max(byHeight, byEdge) - offset));
    }
    Animated.timing(lift, { toValue: target > 0 ? -target : 0, duration: ANDROID_LIFT_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    setInset(target);
  }, [androidKeyboard, root, lift, offset]);

  /** The modal root's height and its bottom on screen; its largest keyboard-free height is the resting height
   * (the APP is portrait only). */
  const onRootLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    if (!Number.isFinite(next) || next <= 0) return;
    if (!keyboardShown.current) restingHeight.current = Math.max(restingHeight.current, next);
    setRoot(current => current.height === next ? current : { height: next, bottom: current.bottom });
    if (Platform.OS !== "android") return;
    rootRef.current?.measureInWindow?.((_x, y, _width, height) => {
      if (Number.isFinite(y) && Number.isFinite(height) && height > 0) setRoot(current => current.bottom === y + height ? current : { height: next, bottom: y + height });
    });
  }, []);

  return { lift, inset, rootRef, onRootLayout };
}

/** Android, main window: the root KeyboardAvoidingView compares its own frame (which starts below the status bar)
 * with the keyboard's top edge on screen, so a bottom input stayed partly under the keyboard (create screen, build 24).
 * Attach `ref` and `onLayout` to a screen root whose last child is an input; `gap` is the bottom padding that lifts it
 * clear: how far the screen's bottom still reaches below the keyboard's top. iOS: always 0 (its avoidance is exact). */
export function useAndroidKeyboardGap() {
  const ref = useRef<View>(null);
  const top = useRef<number | null>(null);
  const [gap, setGap] = useState(0);
  const measure = useCallback(() => {
    const edge = top.current;
    if (Platform.OS !== "android" || edge === null) { setGap(0); return; }
    ref.current?.measureInWindow?.((_x, y, _width, height) => {
      if (Number.isFinite(y) && Number.isFinite(height)) setGap(Math.max(0, Math.round(y + height - edge)));
    });
  }, []);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", event => { top.current = keyboardTop(event); measure(); });
    const hide = Keyboard.addListener("keyboardDidHide", () => { top.current = null; setGap(0); });
    return () => { show.remove(); hide.remove(); };
  }, [measure]);
  return { ref, onLayout: measure, gap };
}
