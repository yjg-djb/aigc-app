import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, Animated, PanResponder, Pressable, StyleSheet, Text, useWindowDimensions, View, type PressableProps } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { colors, motion, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { cartCopy as copy } from "../../shared/messages/cart";

type RevealActions = Pick<PressableProps, "onLongPress" | "accessibilityActions" | "onAccessibilityAction" | "accessibilityHint">;

/** A swipe reveals an explicit action. It never removes an item or claims a mutation succeeded. */
export function CartSwipeRow({ title, open, disabled, deleting = false, onReveal, onRemove, children }: {
  title: string; open: boolean; disabled: boolean; deleting?: boolean; onReveal: (open: boolean) => void;
  onRemove: () => void; children: (actions: RevealActions) => ReactNode;
}) {
  const reduced = useReducedMotion(), { fontScale } = useWindowDimensions();
  const actionWidth = fontScale >= 1.5 ? 112 : 80;
  const [offset] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.timing(offset, { toValue: open ? -actionWidth : 0, duration: reduced ? 0 : motion.quickFeedback, useNativeDriver: true });
    animation.start(); return () => animation.stop();
  }, [open, actionWidth, offset, reduced]);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => !disabled && Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
    onPanResponderMove: (_, gesture) => {
      if (!disabled) offset.setValue(Math.max(-actionWidth, Math.min(0, (open ? -actionWidth : 0) + gesture.dx)));
    },
    onPanResponderRelease: (_, gesture) => {
      const next = !disabled && (gesture.dx < -24 || open && gesture.dx < 24);
      if (!disabled) onReveal(next);
      Animated.timing(offset, { toValue: (disabled ? open : next) ? -actionWidth : 0, duration: reduced ? 0 : motion.quickFeedback, useNativeDriver: true }).start();
    },
    onPanResponderTerminate: () => { offset.setValue(open ? -actionWidth : 0); },
    onPanResponderTerminationRequest: () => true,
  }), [disabled, open, onReveal, actionWidth, offset, reduced]);
  const toggle = () => { if (!disabled) onReveal(!open); };
  return <View testID={`cart-swipe-${title}`} style={styles.row}>
    {open ? <Pressable accessibilityRole="button" accessibilityLabel={copy.removeItem(title)} disabled={disabled}
      accessibilityState={{ disabled, busy: deleting }} onPress={onRemove} style={({ pressed }) => [styles.remove, { width: actionWidth }, (pressed || disabled) && styles.dim]}>
      {deleting ? <ActivityIndicator accessibilityLabel={copy.removing} color={colors.inverse} /> : <Text style={styles.removeText}>{copy.remove}</Text>}
    </Pressable> : null}
    <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: offset }] }}>
      {children({ onLongPress: toggle, accessibilityHint: copy.swipeHint,
        accessibilityActions: disabled ? [] : [{ name: "showRemoval", label: open ? copy.hide : copy.reveal }],
        onAccessibilityAction: event => { if (event.nativeEvent.actionName === "showRemoval") toggle(); } })}
    </Animated.View>
  </View>;
}
const styles = StyleSheet.create({
  row: { borderRadius: radii.lg, overflow: "hidden", backgroundColor: colors.rose },
  remove: { position: "absolute", top: 0, bottom: 0, right: 0, minHeight: touchTargets.minimum, padding: spacing.xs, alignItems: "center", justifyContent: "center", backgroundColor: colors.rose },
  removeText: { ...typography.label, color: colors.inverse, textAlign: "center" }, dim: { opacity: 0.55 },
});
