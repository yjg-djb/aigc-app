import { createElement, type ReactNode } from "react";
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
export const ScrollView = View;
export function Text({ children }: { children?: ReactNode }) { return createElement("span", null, children); }
export function Pressable({ children, onPress, disabled }: { children?: ReactNode; onPress?: () => void; disabled?: boolean }) {
  return createElement("button", { onClick: onPress, disabled }, children);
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
export function Image({ source, accessibilityLabel }: { source?: { uri?: string }; accessibilityLabel?: string }) {
  return createElement("img", { src: source?.uri, alt: accessibilityLabel });
}
export const Platform = { OS: "ios", select: <T,>(values: { ios?: T; default?: T }) => values.ios ?? values.default };
export const StyleSheet = { create: <T,>(styles: T) => styles, absoluteFill: {}, hairlineWidth: 1 };
