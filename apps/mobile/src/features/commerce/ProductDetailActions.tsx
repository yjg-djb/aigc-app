import { Image, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";

const utilityAssets = {
  store: require("../../../assets/product-detail-actions/store.png"),
  support: require("../../../assets/product-detail-actions/support.png"),
  favorite: require("../../../assets/product-detail-actions/favorite.png"),
  cart: require("../../../assets/product-detail-actions/cart.png"),
};

export function ProductDetailHeaderActions({ onBack, onShare }: { onBack: () => void; onShare: () => void }) {
  return <View pointerEvents="box-none" style={styles.header}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.back} onPress={onBack} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><OutlineIcon name="back" size={24} /></Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.share} onPress={onShare} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><OutlineIcon name="share" size={24} /></Pressable>
  </View>;
}

export function ProductDetailActions({ onStore, onSupport, onFavorite, onCart, onCustomize, onBuy, saved = false, favoriteBusy = false }: {
  onStore: () => void; onSupport: () => void; onFavorite: () => void; onCart: () => void;
  onCustomize: () => void; onBuy: () => void; saved?: boolean; favoriteBusy?: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 375 || fontScale >= 1.5;
  return <View testID="product-footer" style={[styles.footer, stacked && styles.footerStacked]}>
    <View style={[styles.utilities, stacked && styles.utilitiesStacked]}>
      {([
        ["store", copy.store, onStore], ["support", copy.support, onSupport],
        ["favorite", saved ? copy.saved : copy.favorite, onFavorite], ["cart", copy.add, onCart],
      ] as const).map(([icon, label, action]) => <Pressable key={icon} accessibilityRole="button" accessibilityLabel={label}
        disabled={icon === "favorite" && favoriteBusy}
        accessibilityState={icon === "favorite" ? { selected: saved, busy: favoriteBusy, disabled: favoriteBusy } : undefined} onPress={action}
        style={({ pressed }) => [styles.utility, stacked && styles.utilityStacked, pressed && styles.pressed]}>
        {saved && icon === "favorite" ? <FigmaIcon name="star" size={20} color={colors.teal} />
          : <View style={styles.iconFrame}><Image accessible={false} source={utilityAssets[icon]} resizeMode="contain" style={styles.utilityIcon} />{icon === "cart" ? <View testID="add-cart-plus" accessible={false} style={styles.plusBadge}><Text style={styles.plusMark}>+</Text></View> : null}</View>}
        <Text style={styles.utilityLabel}>{label}</Text>
      </Pressable>)}
    </View>
    <View style={[styles.primaryActions, stacked && styles.primaryActionsStacked]}>
      <Pressable accessibilityRole="button" onPress={onCustomize} style={({ pressed }) => [styles.customize, pressed && styles.pressed]}><Text style={styles.customizeText}>{copy.customize}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={onBuy} style={({ pressed }) => [styles.buy, pressed && styles.pressed]}><Text style={styles.buyText}>{copy.buy}</Text></Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  header: { position: "absolute", left: 0, right: 0, top: 0, paddingHorizontal: spacing.md, flexDirection: "row", justifyContent: "space-between" },
  headerButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  footer: { flexShrink: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.xxs, paddingTop: spacing.xs, paddingBottom: Platform.OS === "android" ? spacing.lg : spacing.sm, gap: spacing.xxs, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  footerStacked: { flexDirection: "column", paddingHorizontal: spacing.sm },
  utilities: { flexDirection: "row" }, utilitiesStacked: { width: "100%" },
  utility: { minWidth: touchTargets.minimum, minHeight: 54, justifyContent: "center", alignItems: "center", gap: 2 },
  iconFrame: { width: 24, height: 22, justifyContent: "center" },
  plusBadge: { position: "absolute", right: -3, top: -4, width: 13, height: 13, borderRadius: 7, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  plusMark: { color: colors.inverse, fontSize: 12, lineHeight: 13, fontWeight: "700" },
  utilityStacked: { flex: 1 }, utilityIcon: { width: 20, height: 20, tintColor: colors.ink },
  utilityLabel: { ...typography.small, color: colors.muted },
  primaryActions: { flex: 1, flexDirection: "row", gap: spacing.xxs, alignSelf: "stretch" },
  primaryActionsStacked: { flexGrow: 0, flexBasis: "auto" },
  customize: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: spacing.xxs, paddingVertical: spacing.xs },
  buy: { flex: 1.15, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", backgroundColor: colors.ink, borderRadius: radii.sm, paddingHorizontal: spacing.xxs, paddingVertical: spacing.xs },
  customizeText: { ...typography.label, textAlign: "center", color: colors.ink }, buyText: { ...typography.label, textAlign: "center", color: colors.inverse }, pressed: { opacity: 0.62 },
});
