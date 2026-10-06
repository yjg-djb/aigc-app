import { useEffect, useState } from "react";
import { Animated, BackHandler, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { DisplayProductRow, type DisplayProduct } from "./DisplayProductRow";
import { studioProductCopy } from "../../shared/messages/studioProducts";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";
import { colors, motion, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";

/** Anchored to the matching-product button within the full hero hit-test boundary. */
export function StudioProductMiniCard({ visible, products, onClose, onOpenProduct, onRemoveProduct, removalDisabled = false }: {
  visible: boolean; products: readonly DisplayProduct[];
  onRemoveProduct?: (id: string) => void; removalDisabled?: boolean;
  onClose: () => void; onOpenProduct: (id: string) => void;
}) {
  const reduced = useReducedMotion();
  const viewport = useWindowDimensions();
  const layout = resolveMobileLayoutPolicy(viewport);
  const [progress] = useState(() => new Animated.Value(0));
  const [rendered, setRendered] = useState(visible);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const copy = createStudioOverlays.products;
  if ((!visible || removalDisabled) && revealedId !== null) setRevealedId(null);
  if (visible && !rendered) setRendered(true);
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: reduced ? 0 : visible ? motion.standardNavigation : motion.quickFeedback,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => { if (finished && !visible) setRendered(false); });
    return () => animation.stop();
  }, [visible, reduced, progress]);
  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { onClose(); return true; });
    return () => subscription.remove();
  }, [visible, onClose]);
  if (!rendered) return null;
  const width = Math.min(264, viewport.width - 16 - spacing.xs * 3 - touchTargets.minimum);
  return <Animated.View accessibilityViewIsModal accessibilityElementsHidden={!visible}
    importantForAccessibility={visible ? "auto" : "no-hide-descendants"} pointerEvents={visible ? "auto" : "none"}
    testID="studio-product-side-card" style={[styles.anchor, { width, maxHeight: Math.min(280, layout.studioHeroHeight - spacing.xs * 2),
      opacity: progress, transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-18, 0] }) }] }]}>
    <View style={styles.header}><Text style={styles.title}>{studioProductCopy.title}</Text>{onRemoveProduct && products.length ? <Text style={styles.meta}>{studioProductCopy.swipeHint}</Text> : null}</View>
    <ScrollView bounces={false} showsVerticalScrollIndicator={products.length > 1} style={styles.list}>
      {products.length ? products.map(product => <DisplayProductRow key={product.id} product={product} open={revealedId === product.id} disabled={removalDisabled}
        onReveal={open => setRevealedId(open ? product.id : null)} onOpen={() => onOpenProduct(product.id)}
        onRemove={onRemoveProduct ? () => { onRemoveProduct(product.id); setRevealedId(null); } : undefined} />)
        : <View style={styles.card}><Text style={styles.meta}>{copy.unavailable}</Text></View>}
    </ScrollView>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={styles.close}><OutlineIcon name="close" size={18} /></Pressable>
  </Animated.View>;
}

const styles = StyleSheet.create({
  anchor: { position: "absolute", left: touchTargets.minimum + spacing.xs * 2, bottom: spacing.xs, zIndex: 2,
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, ...shadows.card },
  list: { flexShrink: 1 },
  header: { padding: spacing.sm, paddingRight: touchTargets.minimum, minHeight: touchTargets.minimum, justifyContent: "center" },
  card: { minHeight: 64, padding: spacing.xs, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  firstCard: { paddingRight: touchTargets.minimum },
  nextCard: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  image: { width: 36, height: 44, borderRadius: radii.xs, backgroundColor: colors.softFill },
  copy: { flex: 1, minWidth: 0 },
  title: { ...typography.label, color: colors.ink },
  meta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  price: { ...typography.label, color: colors.ink, marginTop: spacing.xxs },
  pressed: { opacity: 0.68 },
  close: { position: "absolute", top: 0, right: 0, width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
});
