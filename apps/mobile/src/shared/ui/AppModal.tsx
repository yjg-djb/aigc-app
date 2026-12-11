import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Animated, KeyboardAvoidingView, Modal, StyleSheet, View, type ModalProps, type ViewProps, type KeyboardAvoidingViewProps } from "react-native";
import { colors, motion } from "../theme/tokens";
import { AppSafeArea } from "./AppSafeArea";

/** A Modal creates another native window and cannot inherit the root inset. */
export function AppModal({ children, transparent, animationType, ...props }: ModalProps) {
  // Native slide translates the entire window, including the dimmer. Only the
  // explicitly marked sheet surface should move inside a transparent window.
  if (transparent && animationType === "slide") return <SlidingModal {...props}>{children}</SlidingModal>;
  return <Modal {...props} animationType={animationType} transparent={transparent} statusBarTranslucent>
    <View style={[styles.fill, !transparent && styles.surface]}>
      <AppSafeArea>{children}</AppSafeArea>
    </View>
  </Modal>;
}

const SheetMotion = createContext<{ progress: Animated.Value; ready: () => void } | null>(null);

function SlidingModal({ children, visible = true, ...props }: ModalProps) {
  const [progress] = useState(() => new Animated.Value(0));
  const [rendered, setRendered] = useState(visible);
  const [measured, setMeasured] = useState(false);
  const [lastChildren, setLastChildren] = useState(children);
  if (visible && children !== lastChildren) setLastChildren(children);
  if (visible && !rendered) setRendered(true);
  useEffect(() => {
    if (!measured) return;
    let current = true;
    const animation = Animated.timing(progress, { toValue: visible ? 1 : 0,
      duration: visible ? motion.standardNavigation : motion.quickFeedback, useNativeDriver: true });
    animation.start(({ finished }) => { if (current && finished && !visible) { setRendered(false); } });
    return () => { current = false; animation.stop(); };
  }, [visible, measured, progress]);
  const motionContext = useMemo(() => ({ progress, ready: () => setMeasured(true) }), [progress]);
  return <Modal {...props} visible={visible || (rendered && measured)} transparent animationType="none" statusBarTranslucent>
    <View style={styles.fill} pointerEvents={visible ? "auto" : "none"}>
      <AppSafeArea><SheetMotion.Provider value={motionContext}>
        {visible ? children : lastChildren}
      </SheetMotion.Provider></AppSafeArea>
    </View>
  </Modal>;
}

function useSheetSurface(onLayout: ViewProps["onLayout"]) {
  const animation = useContext(SheetMotion);
  const [height, setHeight] = useState(0);
  return {
    active: animation !== null,
    onLayout: ((event) => {
      setHeight(event.nativeEvent.layout.height);
      if (event.nativeEvent.layout.height > 0) animation?.ready();
      onLayout?.(event);
    }) satisfies NonNullable<ViewProps["onLayout"]>,
    style: animation ? { opacity: height ? 1 : 0,
      transform: [{ translateY: animation.progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }] } : undefined,
  };
}

export function SheetSurface({ style, onLayout, ...props }: ViewProps) {
  const animated = useSheetSurface(onLayout);
  if (!animated.active) return <View {...props} onLayout={onLayout} style={style} />;
  return <Animated.View {...props} onLayout={animated.onLayout} style={[style, animated.style]} />;
}

const AnimatedKeyboardSurface = Animated.createAnimatedComponent(KeyboardAvoidingView);
export function SheetKeyboardSurface({ style, onLayout, ...props }: KeyboardAvoidingViewProps) {
  const animated = useSheetSurface(onLayout);
  if (!animated.active) return <KeyboardAvoidingView {...props} onLayout={onLayout} style={style} />;
  return <AnimatedKeyboardSurface {...props} onLayout={animated.onLayout} style={[style, animated.style]} />;
}

const styles = StyleSheet.create({ fill: { flex: 1 }, surface: { backgroundColor: colors.canvas } });
