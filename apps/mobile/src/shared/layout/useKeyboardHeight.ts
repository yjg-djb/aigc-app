import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Dimensions, Easing, Keyboard, Platform, StatusBar, type KeyboardEvent, type LayoutChangeEvent, type View } from "react-native";
import { getNativeKeyboardSync } from "./keyboardSyncBridge.ts";

/** High-initial-velocity approximation of iOS keyboard Curve 7 for non-native fallbacks. */
const keyboardEasing = typeof Easing?.bezier === "function" ? Easing.bezier(0.10, 0.76, 0.55, 0.96) : undefined;
const ANDROID_LIFT_MS = 160;
let nextKeyboardSyncId = 0;

type AndroidKeyboard = { height: number; top: number | null };

function keyboardHeight(event: KeyboardEvent | undefined) {
  const value = event?.endCoordinates?.height;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
/** Keyboard top edge in screen coordinates, shared with the measured modal root. */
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

/** Native-driven composer translation. `offset` is its resting bottom padding minus the desired keyboard gap.
 * A fully resized root can move down by at most offset, using only that existing padding; list inset stays >= 0.
 *
 * iOS (iOS 29-31, 2026-11-04/09): a layout change made after keyboardWillShow trails the keyboard by a render, so the
 * composer lagged on the way up and down. The lift starts from the keyboard event itself, with the keyboard's
 * duration, on the native driver: no render in between. Use the measured modal bottom to avoid counting the
 * iOS bottom safe area a second time; keyboard height is only a fallback until measurement is available.
 *
 * Android: the modal window may or may not be resized for the keyboard (edge-to-edge windows are not), and the modal
 * draws to the bottom of the screen, behind the navigation bar, which the reported keyboard height leaves out: in
 * build 24 the composer stayed half under the keyboard. Attach `rootRef` and `onRootLayout` to the modal root. The
 * lift is the larger of (a) the root's bottom minus the keyboard's top edge, both on screen, and (b) the reported
 * height plus the navigation bar, less what the window already gave back (its shrink). A resized window must not be lifted twice. */
export function useKeyboardLift(offset = 0, enabled = true, nativeExtraGap = 0) {
  const [lift] = useState(() => new Animated.Value(0));
  const [inset, setInset] = useState(0);
  const [androidKeyboard, setAndroidKeyboard] = useState<AndroidKeyboard>({ height: 0, top: null });
  const [root, setRoot] = useState({ height: 0, bottom: 0 });
  const [syncId] = useState(() => `ido-kb-sync-${++nextKeyboardSyncId}`);
  const rootRef = useRef<View>(null);
  const restingHeight = useRef(0);
  const keyboardShown = useRef(false);
  const rootBottom = useRef<number | null>(null);
  const measurement = useRef(0);
  const refreshIOS = useRef<(() => void) | null>(null);
  const lastIOSApplied = useRef<{ visible: boolean; target: number } | null>(null);
  const nativeBridge = enabled && Platform.OS === "ios" ? getNativeKeyboardSync() : null;
  const nativeSyncId = nativeBridge ? syncId : null;
  useEffect(() => () => { measurement.current++; }, []);

  useEffect(() => {
    if (!nativeBridge || !nativeSyncId) return;
    nativeBridge.register(nativeSyncId, nativeExtraGap);
    return () => {
      nativeBridge.unregister(nativeSyncId);
    };
  }, [nativeBridge, nativeExtraGap, nativeSyncId]);

  useEffect(() => {
    if (!enabled) {
      keyboardShown.current = false;
      lastIOSApplied.current = null;
      lift.setValue(0);
      setInset(current => (current === 0 ? current : 0));
      setAndroidKeyboard(current => (current.height === 0 && current.top === null ? current : { height: 0, top: null }));
      return;
    }
    if (Platform.OS === "ios") {
      let lastFrame: KeyboardEvent | undefined;
      const apply = (event: KeyboardEvent | undefined, visible: boolean, measured = false) => {
        lastFrame = event;
        const keyboard = visible ? keyboardHeight(event) : 0;
        keyboardShown.current = keyboard > 0;
        const top = keyboardTop(event), bottom = rootBottom.current;
        const overlap = top !== null && bottom !== null ? Math.max(0, bottom - top) : keyboard;
        const target = keyboard > 0 ? Math.max(0, overlap - offset) : 0;
        if (lastIOSApplied.current && lastIOSApplied.current.visible === visible && lastIOSApplied.current.target === target) {
          return;
        }
        lastIOSApplied.current = { visible, target };
        if (!nativeBridge) {
          const duration = !measured && event?.duration && event.duration > 0 ? event.duration : 0;
          Animated.timing(lift, { toValue: target === 0 ? 0 : -target, duration, easing: keyboardEasing, useNativeDriver: true }).start();
        }
        setInset(Math.max(0, target));
      };
      refreshIOS.current = () => { if (keyboardShown.current) apply(lastFrame, true, true); };
      const show = Keyboard.addListener("keyboardWillShow", event => apply(event, true));
      const change = Keyboard.addListener("keyboardWillChangeFrame", event => { if (keyboardShown.current && Keyboard.isVisible()) apply(event, true); });
      const hide = Keyboard.addListener("keyboardWillHide", event => apply(event, false));
      return () => { refreshIOS.current = null; show.remove(); change.remove(); hide.remove(); };
    }
    const show = Keyboard.addListener("keyboardDidShow", event => { keyboardShown.current = true; setAndroidKeyboard({ height: keyboardHeight(event), top: keyboardTop(event) }); });
    const hide = Keyboard.addListener("keyboardDidHide", () => { keyboardShown.current = false; setAndroidKeyboard({ height: 0, top: null }); });
    return () => { show.remove(); hide.remove(); };
  }, [enabled, lift, nativeBridge, offset]);

  useEffect(() => {
    if (!enabled || Platform.OS === "ios") return;
    let target = 0;
    if (androidKeyboard.height > 0) {
      const shrink = Math.max(0, restingHeight.current - root.height);
      const byHeight = androidKeyboard.height + androidBottomBar() - shrink;
      const byEdge = androidKeyboard.top !== null && root.bottom > 0 ? root.bottom - androidKeyboard.top : 0;
      target = Math.round(Math.max(0, byHeight, byEdge) - offset);
    }
    Animated.timing(lift, { toValue: target === 0 ? 0 : -target, duration: ANDROID_LIFT_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    setInset(Math.max(0, target));
  }, [androidKeyboard, enabled, root, lift, offset]);

  const measureRoot = useCallback((heightHint?: number) => {
    const ticket = ++measurement.current;
    rootRef.current?.measureInWindow?.((_x, y, _width, height) => {
      if (ticket !== measurement.current || !Number.isFinite(y) || !Number.isFinite(height) || height <= 0) return;
      const changed = rootBottom.current !== y + height;
      rootBottom.current = y + height;
      if (Platform.OS === "ios") { if (changed) refreshIOS.current?.(); }
      else setRoot(current => current.bottom === y + height ? current : { height: heightHint ?? current.height, bottom: y + height });
    });
  }, []);

  useEffect(() => {
    if (enabled && Platform.OS === "ios") measureRoot();
  }, [enabled, measureRoot]);

  /** The modal root's height and its bottom on screen; its largest keyboard-free height is the resting height
   * (the APP is portrait only). */
  const onRootLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    if (!Number.isFinite(next) || next <= 0) return;
    if (!keyboardShown.current) restingHeight.current = Math.max(restingHeight.current, next);
    setRoot(current => current.height === next ? current : { height: next, bottom: current.bottom });
    measureRoot(next);
  }, [measureRoot]);

  return { lift, inset, rootRef, onRootLayout, nativeSyncId };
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
