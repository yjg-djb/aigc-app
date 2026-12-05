import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";

import { useReducedMotion } from "../accessibility/useReducedMotion.ts";
import { ToastCapsule } from "./ToastCapsule.tsx";
import { ToastContext, type ToastApi, type ToastOptions, type ToastTone } from "./toastContext.ts";

type ActiveToast = {
  readonly id: number;
  readonly message: string;
  readonly tone: ToastTone;
  readonly durationMs: number;
};

const DEFAULT_DURATION_MS = 2200;

export function ToastProvider({ children }: { readonly children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const [active, setActive] = useState<ActiveToast | null>(null);
  const [progress] = useState(() => new Animated.Value(0));
  const nextId = useRef(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeAnim = useRef<Animated.CompositeAnimation | null>(null);

  const clearScheduled = useCallback(() => {
    if (hideTimer.current !== null) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
    if (activeAnim.current) {
      activeAnim.current.stop();
      activeAnim.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearScheduled();
    setActive(null);
    progress.setValue(0);
  }, [clearScheduled, progress]);

  const show = useCallback((messageOrOptions: string | ToastOptions, toneArg?: ToastTone) => {
    const options: ToastOptions = typeof messageOrOptions === "string"
      ? { message: messageOrOptions, tone: toneArg }
      : messageOrOptions;
    const message = options.message.trim();
    if (!message) return;
    clearScheduled();
    nextId.current += 1;
    setActive({
      id: nextId.current,
      message,
      tone: options.tone ?? "success",
      durationMs: Math.max(800, Math.min(6000, options.durationMs ?? DEFAULT_DURATION_MS)),
    });
  }, [clearScheduled]);

  useEffect(() => {
    if (!active) return;
    let current = true;
    const toastId = active.id;
    const durationMs = active.durationMs;

    if (reducedMotion) {
      progress.setValue(1);
      hideTimer.current = setTimeout(() => {
        if (!current) return;
        setActive((prev) => (prev?.id === toastId ? null : prev));
        progress.setValue(0);
      }, durationMs);
      return () => {
        current = false;
        clearScheduled();
      };
    }

    progress.setValue(0);
    const enter = Animated.timing(progress, {
      toValue: 1,
      duration: 210,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    activeAnim.current = enter;
    enter.start(({ finished }) => {
      if (!current || !finished) return;
      hideTimer.current = setTimeout(() => {
        if (!current) return;
        const exit = Animated.timing(progress, {
          toValue: 0,
          duration: 180,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        });
        activeAnim.current = exit;
        exit.start(({ finished: exitDone }) => {
          if (current && exitDone) {
            setActive((prev) => (prev?.id === toastId ? null : prev));
          }
        });
      }, durationMs);
    });

    return () => {
      current = false;
      clearScheduled();
    };
  }, [active, clearScheduled, progress, reducedMotion]);

  const api = useMemo<ToastApi>(() => ({ show, hide }), [hide, show]);
  const animatedStyle = useMemo(() => ({
    opacity: progress,
    transform: [
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] }) },
    ],
  }), [progress]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {active ? (
        <View pointerEvents="none" style={styles.layer}>
          <Animated.View style={[styles.wrap, animatedStyle]}>
            <ToastCapsule testID="global-toast" message={active.message} tone={active.tone} />
          </Animated.View>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFill,
    zIndex: 60,
    justifyContent: "flex-end",
  },
  wrap: {
    alignItems: "center",
    paddingBottom: 88,
    paddingHorizontal: 16,
  },
});
