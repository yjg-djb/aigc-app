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

export function ProductDetailHeaderActions({ onBack, onShare, onFavorite, saved = false, favoriteBusy = false, solid = false }: {
  onBack: () => void; onShare?: () => void; onFavorite?: () => void; saved?: boolean; favoriteBusy?: boolean; solid?: boolean;
}) {
  return <View pointerEvents="box-none" style={[styles.header, solid && styles.headerSolid]}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.back} onPress={onBack} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><OutlineIcon name="back" size={24} /></Pressable>
    <View testID="product-header-actions" style={styles.headerActions}>
      {onFavorite ? <Pressable accessibilityRole="button" accessibilityLabel={saved ? copy.saved : copy.favorite}
        accessibilityState={{ selected: saved, busy: favoriteBusy, disabled: favoriteBusy }} disabled={favoriteBusy} onPress={onFavorite}
        style={({ pressed }) => [styles.headerButton, (pressed || favoriteBusy) && styles.pressed]}>
        {saved ? <FigmaIcon name="star" size={24} color={colors.teal} /> : <Image accessible={false} source={utilityAssets.favorite} resizeMode="contain" style={styles.favoriteIcon} />}
      </Pressable> : null}
      {onShare ? <Pressable accessibilityRole="button" accessibilityLabel={copy.share} onPress={onShare} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><OutlineIcon name="productShare" size={24} color={colors.ink} /></Pressable> : null}
    </View>
  </View>;
}

export function ProductDetailActions({ onStore, onSupport, onCart, onCustomize, onBuy, customizeDisabled = false, buyDisabled = false, cartDisabled = false, inactive = false }: {
  onStore: () => void; onSupport: () => void; onCart: () => void;
  onCustomize: () => void; onBuy: () => void; customizeDisabled?: boolean; buyDisabled?: boolean; cartDisabled?: boolean;
  /** The product is still being read: the bar keeps its place but nothing can be pressed. */
  inactive?: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  // Reserve enough room for all four CJK characters at the user's font size.
  const labelWidth = Math.max(copy.customize.length, copy.buy.length) * typography.label.fontSize * fontScale;
  const actionWidth = Math.ceil(labelWidth + spacing.sm * 2 + 2);
  const utilityWidth = Math.max(touchTargets.minimum, typography.small.fontSize * fontScale * 2 + spacing.xxs * 2);
  const stacked = width < utilityWidth * 3 + actionWidth * 2 + spacing.xxs + spacing.xs * 3 || fontScale >= 1.5;
  const verticalActions = stacked && width - spacing.sm * 2 < actionWidth * 2 + spacing.xxs;
  return <View testID="product-footer" style={[styles.footer, stacked && styles.footerStacked]}>
    <View style={[styles.utilities, stacked && styles.utilitiesStacked]}>
      {([
        ["store", copy.store, onStore], ["support", copy.support, onSupport], ["cart", copy.add, onCart],
      ] as const).map(([icon, label, action]) => <Pressable key={icon} accessibilityRole="button" accessibilityLabel={label}
        onPress={action} disabled={inactive || icon === "cart" && cartDisabled} accessibilityState={{ disabled: inactive || icon === "cart" && cartDisabled }}
        style={({ pressed }) => [styles.utility, { minWidth: utilityWidth }, stacked && styles.utilityStacked, (pressed || icon === "cart" && cartDisabled) && styles.pressed]}>
        <View style={styles.iconFrame}><Image accessible={false} source={utilityAssets[icon]} resizeMode="contain" style={styles.utilityIcon} />{icon === "cart" ? <View testID="add-cart-plus" accessible={false} style={styles.plusBadge}><Text style={styles.plusMark}>+</Text></View> : null}</View>
        <Text style={styles.utilityLabel}>{icon === "cart" ? copy.addShort : label}</Text>
      </Pressable>)}
    </View>
    <View testID="product-primary-actions" style={[styles.primaryActions, stacked && styles.primaryActionsStacked, verticalActions && styles.primaryActionsVertical]}>
      <Pressable accessibilityRole="button" onPress={onCustomize} disabled={customizeDisabled} accessibilityState={{ disabled: customizeDisabled }} style={({ pressed }) => [styles.primaryAction, styles.customize, verticalActions && styles.primaryActionVertical, customizeDisabled ? styles.customizeDisabled : pressed && styles.pressed]}><Text style={[styles.customizeText, customizeDisabled && styles.customizeDisabledText]}>{copy.customize}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={onBuy} disabled={buyDisabled} accessibilityState={{ disabled: buyDisabled }} style={({ pressed }) => [styles.primaryAction, styles.buy, verticalActions && styles.primaryActionVertical, (pressed || buyDisabled) && styles.pressed]}><Text style={styles.buyText}>{copy.buy}</Text></Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  header: { position: "absolute", left: 0, right: 0, top: 0, paddingHorizontal: spacing.md, flexDirection: "row", justifyContent: "space-between" },
  headerSolid: { backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  headerButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  headerActions: { flexDirection: "row", gap: spacing.xs },
  favoriteIcon: { width: 24, height: 24, tintColor: colors.ink },
  footer: { flexShrink: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.xs, paddingTop: spacing.xs, paddingBottom: Platform.OS === "android" ? spacing.lg : spacing.sm, gap: spacing.xs, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  footerStacked: { flexDirection: "column", paddingHorizontal: spacing.sm },
  utilities: { flexDirection: "row" }, utilitiesStacked: { width: "100%" },
  utility: { minWidth: touchTargets.minimum, minHeight: 54, justifyContent: "center", alignItems: "center", gap: 2 },
  iconFrame: { width: 24, height: 22, justifyContent: "center" },
  plusBadge: { position: "absolute", right: -3, top: -4, width: 13, height: 13, borderRadius: 7, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  plusMark: { color: colors.inverse, fontSize: 12, lineHeight: 13, fontWeight: "700" },
  utilityStacked: { flex: 1 }, utilityIcon: { width: 20, height: 20, tintColor: colors.ink },
  utilityLabel: { ...typography.small, color: colors.muted },
  primaryActions: { flex: 1, flexDirection: "row", gap: spacing.xxs, alignSelf: "stretch" },
  primaryActionsStacked: { flexGrow: 0, flexBasis: "auto", width: "100%" },
  primaryActionsVertical: { flexDirection: "column" },
  primaryAction: { flexGrow: 1, flexBasis: 0, minWidth: 0, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", borderRadius: radii.sm, borderWidth: 1, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  primaryActionVertical: { flexGrow: 0, flexBasis: "auto" },
  customize: { borderColor: colors.strongLine },
  buy: { backgroundColor: colors.ink, borderColor: colors.ink },
  customizeDisabled: { backgroundColor: colors.softFill, borderColor: colors.line },
  customizeDisabledText: { color: colors.muted },
  customizeText: { ...typography.label, flexShrink: 1, alignSelf: "stretch", textAlign: "center", color: colors.ink }, buyText: { ...typography.label, flexShrink: 1, alignSelf: "stretch", textAlign: "center", color: colors.inverse }, pressed: { opacity: 0.62 },
});
