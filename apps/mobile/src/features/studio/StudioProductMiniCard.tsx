import { useEffect, useRef, useState } from "react";
import { Animated, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";
import { colors, motion, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import type { MatchedProduct } from "./StudioPanels";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";

/** Anchored to the matching-product button within the full hero hit-test boundary. */
export function StudioProductMiniCard({ visible, product, onClose, onOpenProduct }: {
  visible: boolean; product: MatchedProduct | undefined; onClose: () => void; onOpenProduct: () => void;
}) {
  const reduced = useReducedMotion();
  const viewport = useWindowDimensions();
  const layout = resolveMobileLayoutPolicy(viewport);
  const progress = useRef(new Animated.Value(0)).current;
  const [rendered, setRendered] = useState(visible);
  const copy = createStudioOverlays.products;
  useEffect(() => {
    if (visible) setRendered(true);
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
  const width = Math.min(320, viewport.width - 16 - spacing.xs * 3 - touchTargets.minimum);
  return <Animated.View accessibilityViewIsModal accessibilityElementsHidden={!visible}
    importantForAccessibility={visible ? "auto" : "no-hide-descendants"} pointerEvents={visible ? "auto" : "none"}
    testID="studio-product-side-card" style={[styles.anchor, { width, maxHeight: layout.studioHeroHeight - spacing.xs * 2,
      opacity: progress, transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-18, 0] }) }] }]}>
    <ScrollView bounces={false}>
      {product ? <Pressable accessibilityRole="button" accessibilityLabel={copy.view(product.title)} onPress={onOpenProduct} style={[styles.card, layout.isLargeText && styles.cardLarge]}>
        <Image source={product.source} resizeMode="cover" style={styles.image} />
        <View style={styles.copy}>
          <Text style={styles.title}>{product.title}</Text>
          <Text style={styles.meta}>{product.type} · {product.material}</Text>
          <Text style={styles.price}>{product.price}</Text>
        </View>
      </Pressable> : <View style={styles.card}><Text style={styles.meta}>{copy.unavailable}</Text></View>}
    </ScrollView>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={styles.close}><AppIcon name="close" color={colors.ink} size={16} /></Pressable>
  </Animated.View>;
}

const styles = StyleSheet.create({
  anchor: { position: "absolute", left: touchTargets.minimum + spacing.xs * 2, bottom: spacing.xs, zIndex: 2,
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, ...shadows.card },
  card: { minHeight: 88, padding: spacing.sm, paddingRight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  image: { width: 44, height: 56, borderRadius: radii.xs, backgroundColor: colors.softFill },
  cardLarge: { flexDirection: "column", alignItems: "stretch" },
  copy: { flex: 1, minWidth: 0 },
  title: { ...typography.label, color: colors.ink },
  meta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  price: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  close: { position: "absolute", top: 0, right: 0, width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
});
