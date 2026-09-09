import { Image, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { createStudioOverlays } from "../../shared/messages/createStudioOverlays.zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import type { MatchedProduct } from "./StudioPanels";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";

export function StudioProductMiniCard({ visible, product, onClose, onOpenProduct }: {
  visible: boolean; product: MatchedProduct | undefined; onClose: () => void; onOpenProduct: () => void;
}) {
  const reduced = useReducedMotion();
  const { isLargeText } = resolveMobileLayoutPolicy(useWindowDimensions());
  const copy = createStudioOverlays.products;
  return <Modal visible={visible} transparent animationType={reduced ? "none" : "fade"} onRequestClose={onClose}>
    <View style={styles.root}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={styles.anchor}>
        {product ? <Pressable accessibilityRole="button" accessibilityLabel={copy.view(product.title)} onPress={onOpenProduct} style={[styles.card, isLargeText && styles.cardLarge]}>
          <Image source={product.source} resizeMode="cover" style={styles.image} />
          <View style={styles.copy}>
            <Text numberOfLines={isLargeText ? undefined : 2} style={styles.title}>{product.title}</Text>
            <Text numberOfLines={isLargeText ? undefined : 1} style={styles.meta}>{product.type} · {product.material}</Text>
            <Text style={styles.price}>{product.price}</Text>
          </View>
        </Pressable> : <View style={styles.card}><Text style={styles.meta}>{copy.unavailable}</Text></View>}
        <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={styles.close}><AppIcon name="close" color={colors.ink} size={18} /></Pressable>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end", paddingBottom: 108, paddingHorizontal: 23 },
  anchor: { width: "100%", maxWidth: 440, alignSelf: "center" },
  card: { minHeight: 104, padding: spacing.sm, paddingRight: touchTargets.minimum, borderRadius: radii.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm, ...shadows.card },
  image: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.softFill },
  cardLarge: { flexDirection: "column", alignItems: "stretch" },
  copy: { flex: 1, minWidth: 0, paddingRight: spacing.xs },
  title: { ...typography.heading, color: colors.ink },
  meta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  price: { ...typography.heading, color: colors.ink, marginTop: spacing.xs },
  close: { position: "absolute", top: 0, right: 0, width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
});
