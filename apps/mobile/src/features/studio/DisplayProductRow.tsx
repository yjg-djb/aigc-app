import { useEffect, useMemo, useState } from "react";
import { Animated, Image, type ImageSourcePropType, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { studioProductCopy as copy } from "../../shared/messages/studioProducts.ts";
import { colors, motion, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";

export type DisplayProduct = { id: string; title: string; price: string; source?: ImageSourcePropType; onImageError?: () => void };
const actionWidth = 72;
const isHorizontalProductSwipe = (dx: number, dy: number) => Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5;
const revealsProductRemoval = (dx: number, wasOpen: boolean) => dx < -24 || wasOpen && dx < 24;

/** Horizontal gestures reveal an action; only an explicit remove press changes selection. */
export function DisplayProductRow({ product, open, disabled, onReveal, onOpen, onRemove }: {
  product: DisplayProduct; open: boolean; disabled: boolean; onReveal: (open: boolean) => void;
  onOpen: () => void; onRemove?: () => void;
}) {
  const reduced = useReducedMotion();
  const [offset] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.timing(offset, { toValue: open && !disabled ? -actionWidth : 0, duration: reduced ? 0 : motion.quickFeedback, useNativeDriver: true });
    animation.start(); return () => animation.stop();
  }, [open, disabled, offset, reduced]);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => Boolean(onRemove && !disabled && isHorizontalProductSwipe(gesture.dx, gesture.dy)),
    onPanResponderMove: (_, gesture) => offset.setValue(Math.max(-actionWidth, Math.min(0, (open ? -actionWidth : 0) + gesture.dx))),
    onPanResponderRelease: (_, gesture) => {
      const next = revealsProductRemoval(gesture.dx, open);
      onReveal(next);
      Animated.timing(offset, { toValue: next ? -actionWidth : 0, duration: reduced ? 0 : motion.quickFeedback, useNativeDriver: true }).start();
    },
    onPanResponderTerminate: () => { offset.setValue(open ? -actionWidth : 0); },
    onPanResponderTerminationRequest: () => true,
  }), [onRemove, disabled, offset, open, onReveal, reduced]);
  return <View style={styles.row}>
    {open && onRemove && !disabled ? <Pressable accessibilityRole="button" accessibilityLabel={copy.removeItem(product.title)} onPress={onRemove}
      style={({ pressed }) => [styles.remove, pressed && styles.pressed]}><Text style={styles.removeText}>{copy.remove}</Text></Pressable> : null}
    <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: offset }] }}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.view(product.title)} accessibilityState={{ disabled }} disabled={disabled}
        accessibilityHint={onRemove ? copy.swipeHint : undefined}
        accessibilityActions={onRemove && !disabled ? [{ name: "showRemoval", label: open ? copy.close : copy.reveal }] : []}
        onAccessibilityAction={event => { if (event.nativeEvent.actionName === "showRemoval") onReveal(!open); }}
        onPress={() => { if (open) onReveal(false); else onOpen(); }} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
        {product.source ? <Image source={product.source} accessibilityLabel={product.title} onError={product.onImageError} resizeMode="contain" style={styles.image} />
          : <View style={[styles.image, styles.placeholder]}><OutlineIcon name="package" size={24} /></View>}
        <View style={styles.copy}><Text style={styles.title}>{product.title}</Text>{product.price ? <Text style={styles.price}>{product.price}</Text> : null}</View>
      </Pressable>
    </Animated.View>
  </View>;
}
const styles = StyleSheet.create({
  row: { overflow: "hidden", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  card: { minHeight: 76, padding: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: colors.surface },
  image: { width: 44, height: 52, borderRadius: radii.xs, backgroundColor: colors.softFill },
  placeholder: { alignItems: "center", justifyContent: "center" }, copy: { flex: 1, minWidth: 0 },
  title: { ...typography.label, color: colors.ink }, price: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  remove: { position: "absolute", right: 0, top: 0, bottom: 0, width: actionWidth, minHeight: touchTargets.minimum, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center" },
  removeText: { ...typography.label, color: colors.inverse }, pressed: { opacity: 0.68 },
});
