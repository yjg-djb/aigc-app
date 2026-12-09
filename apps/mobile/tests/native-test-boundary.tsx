import { createElement, type ReactNode } from "react";
import type { PanResponderCallbacks } from "react-native";
export const PanResponder = { create: (callbacks: PanResponderCallbacks) => ({ panHandlers: {}, callbacks }) };
export const nativeEvents = {
  url: null as null | ((event: { url: string }) => void),
  back: null as null | (() => boolean),
  activity: new Set<(state: string) => void>(),
  initialUrl: null as string | null,
};
export const Linking = {
  async getInitialURL() { return nativeEvents.initialUrl; },
  addEventListener(_name: string, callback: NonNullable<typeof nativeEvents.url>) {
    nativeEvents.url = callback;
    return { remove() { if (nativeEvents.url === callback) nativeEvents.url = null; } };
  },
};
export const BackHandler = { addEventListener(_name: string, callback: NonNullable<typeof nativeEvents.back>) {
  nativeEvents.back = callback;
  return { remove() { if (nativeEvents.back === callback) nativeEvents.back = null; } };
} };
export const AppState = { currentState: "active", addEventListener(_name: string, callback: (state: string) => void) {
  nativeEvents.activity.add(callback); return { remove() { nativeEvents.activity.delete(callback); } };
} };
export function View({ children, accessibilityElementsHidden, importantForAccessibility }: {
  children?: ReactNode; accessibilityElementsHidden?: boolean; importantForAccessibility?: string;
}) { return createElement("div", { "data-hidden": accessibilityElementsHidden, "data-accessibility": importantForAccessibility }, children); }
export const SafeAreaView = View;
export const KeyboardAvoidingView = View;
type KeyboardListener = (event?: { endCoordinates: { height: number }; duration: number }) => void;
export const keyboardListeners = new Map<string, Set<KeyboardListener>>();
export const Keyboard = {
  visible: false,
  isVisible() { return this.visible; },
  dismiss() { emitKeyboard(false); },
  addListener(name: string, callback: KeyboardListener) {
    const listeners = keyboardListeners.get(name) ?? new Set<KeyboardListener>();
    keyboardListeners.set(name, listeners); listeners.add(callback);
    return { remove() { listeners.delete(callback); } };
  },
};
/** `height` is the reported keyboard frame height (iOS endCoordinates) for listeners that read it. */
export function emitKeyboard(visible: boolean, height = 300, screenY?: number) {
  Keyboard.visible = visible;
  const payload = { endCoordinates: { height: visible ? height : 0, ...(screenY === undefined ? {} : { screenY }) }, duration: 0 };
  for (const event of visible ? ["keyboardWillShow", "keyboardDidShow"] : ["keyboardWillHide", "keyboardDidHide"]) {
    for (const callback of keyboardListeners.get(event) ?? []) callback(payload);
  }
}
export const LayoutAnimation = { configureNext() {}, Types: { keyboard: "keyboard" } };
export const ScrollView = View;
export function ActivityIndicator({ testID }: { testID?: string }) { return createElement("span", { "data-testid": testID, role: "progressbar" }); }
export function RefreshControl() { return null; }
export function Modal({ visible = true, children }: { visible?: boolean; children?: ReactNode }) { return visible ? createElement("div", { role: "dialog" }, children) : null; }
export const Alert = { alert: (_title: string, _body?: string, buttons?: readonly { text?: string; style?: string; onPress?: () => void }[]) => { alertCalls.push(buttons ?? []); } };
export const alertCalls: (readonly { text?: string; style?: string; onPress?: () => void }[])[] = [];
export function FlatList<T>({ data, renderItem, keyExtractor, numColumns, ListEmptyComponent, ListFooterComponent }: {
  data: readonly T[]; renderItem: (value: { item: T; index: number }) => ReactNode; keyExtractor: (item: T, index: number) => string;
  numColumns?: number; ListEmptyComponent?: ReactNode; ListFooterComponent?: ReactNode;
}) { return createElement("div", { "data-columns": numColumns }, data.length ? data.map((item, index) => createElement("div", { key: keyExtractor(item, index) }, renderItem({ item, index }))) : ListEmptyComponent, ListFooterComponent); }
export function useWindowDimensions() { return { width: 390, height: 844, fontScale: 1 }; }
/** Mutable in tests: `screen` minus `window` (minus the status bar) is the Android bottom bar estimate. */
export const Dimensions = { metrics: { screen: { width: 390, height: 844 }, window: { width: 390, height: 844 } } as Record<string, { width: number; height: number }>,
  get(name: string) { return this.metrics[name] ?? this.metrics.window!; } };
export function Text({ children, testID }: { children?: ReactNode; testID?: string }) { return createElement("span", { "data-testid": testID }, children); }
export function Pressable({ children, onPress, disabled, accessibilityLabel }: { children?: ReactNode; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string }) {
  return createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel }, children);
}
export function TextInput({ accessibilityLabel, value, onChangeText, onSubmitEditing }: {
  accessibilityLabel?: string; value?: string; onChangeText?: (value: string) => void; onSubmitEditing?: () => void;
}) {
  return createElement("input", { "aria-label": accessibilityLabel, value,
    onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    onKeyDown: (event: { key: string }) => { if (event.key === "Enter") onSubmitEditing?.(); },
  });
}
export const StatusBar = Object.assign(() => null, { currentHeight: 0 });
export function Image({ source, accessibilityLabel, onError }: { source?: { uri?: string }; accessibilityLabel?: string; onError?: () => void }) {
  return createElement("img", { src: source?.uri, alt: accessibilityLabel, onError });
}
export const Platform = { OS: "ios", select: <T,>(values: { ios?: T; default?: T }) => values.ios ?? values.default };
export const PixelRatio = { get: () => 3 };
export const StyleSheet = { create: <T,>(styles: T) => styles, absoluteFill: {}, hairlineWidth: 1 };

// Synchronous animation boundary: assertions cover events and final layout, not native frame timing.
class TestAnimatedValue {
  constructor(public current: number) {}
  setValue(value: number) { this.current = value; }
  interpolate({ outputRange }: { outputRange: number[] }) { return this.current ? outputRange[1] : outputRange[0]; }
}
export const Animated = {
  loop: (animation: { start: () => void; stop: () => void }) => ({ start: () => animation.start(), stop: () => animation.stop() }),
  Value: TestAnimatedValue,
  createAnimatedComponent: <T,>(component: T): T => component,
  View: ({ children, testID, accessibilityViewIsModal, accessibilityElementsHidden, accessibilityRole, accessibilityLabel }: { children?: ReactNode; testID?: string; accessibilityViewIsModal?: boolean; accessibilityElementsHidden?: boolean; accessibilityRole?: string; accessibilityLabel?: string }) => createElement("div", { "data-testid": testID, role: accessibilityViewIsModal ? "dialog" : accessibilityRole, "aria-label": accessibilityLabel, hidden: accessibilityElementsHidden }, children),
  sequence: (animations: { start: () => void; stop: () => void }[]) => ({
    start(callback?: (result: { finished: boolean }) => void) { for (const animation of animations) animation.start(); callback?.({ finished: true }); },
    stop() { for (const animation of animations) animation.stop(); },
  }),
  timing: (value: TestAnimatedValue, options: { toValue: number }) => ({
    start(callback?: (result: { finished: boolean }) => void) { value.current = options.toValue; callback?.({ finished: true }); },
    stop() {},
  }),
};
export const Easing = { linear: (value: number) => value, cubic: (value: number) => value ** 3,
  out: (easing: (value: number) => number) => (value: number) => 1 - easing(1 - value),
  bezier: () => (value: number) => value, quad: (value: number) => value * value,
  inOut: (easing: (value: number) => number) => easing };

export const AccessibilityInfo = { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) };
export const Share = {
  sharedAction: "sharedAction",
  dismissedAction: "dismissedAction",
  async share() { return { action: "sharedAction" as const }; },
};
