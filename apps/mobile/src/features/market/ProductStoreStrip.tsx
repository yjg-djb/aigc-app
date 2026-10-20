import { Pressable, StyleSheet, Text, View } from "react-native";

import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";

/** The product's store between information and reviews; opens the same store page as the footer "店铺" action. */
export function ProductStoreStrip({ name, onOpen }: { readonly name: string; readonly onOpen: () => void }) {
  return <Pressable testID="product-store-strip" accessibilityRole="button" accessibilityLabel={`${copy.enterStore}：${name}`} onPress={onOpen}
    style={({ pressed }) => [styles.strip, pressed && styles.pressed]}>
    <View style={styles.mark}><FigmaIcon name="store-glyph" size={22} color={colors.ink} /></View>
    <View style={styles.copy}>
      <Text numberOfLines={1} style={styles.name}>{name}</Text>
      <Text style={styles.verified}>{copy.storeVerified}</Text>
    </View>
    <View style={styles.enter}><Text style={styles.enterText}>{copy.enterStore}</Text><AppIcon name="chevron-right" color={colors.ink} size={14} /></View>
  </Pressable>;
}

const styles = StyleSheet.create({
  strip: { marginHorizontal: -spacing.md, marginTop: spacing.sm, padding: spacing.md, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  mark: { width: 40, height: 40, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  name: { ...typography.label, color: colors.ink },
  verified: { ...typography.small, color: colors.muted },
  enter: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.ink, flexDirection: "row", alignItems: "center", gap: spacing.xxs },
  enterText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  pressed: { opacity: 0.62 },
});
