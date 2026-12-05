import { useEffect, useState, type Ref } from "react";
import { Animated, Easing, Image, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";

const utilityAssets = {
  store: require("../../../assets/product-detail-actions/store.png"),
  support: require("../../../assets/product-detail-actions/support.png"),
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
        <OutlineIcon name={saved ? "railStar" : "starOutline"} size={24} color={saved ? colors.gold : colors.ink} />
      </Pressable> : null}
      {onShare ? <Pressable accessibilityRole="button" accessibilityLabel={copy.share} onPress={onShare} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}><OutlineIcon name="productShare" size={24} color={colors.ink} /></Pressable> : null}
    </View>
  </View>;
}

export function ProductDetailActions({ onStore, onSupport, onCart, onCustomize, onBuy, customizeDisabled = false, buyDisabled = false, cartDisabled = false, inactive = false, cartIconRef, cartPulseKey = 0, cartPulseQuantity = 1 }: {
  onStore: () => void; onSupport: () => void; onCart: () => void;
  onCustomize: () => void; onBuy: () => void; customizeDisabled?: boolean; buyDisabled?: boolean; cartDisabled?: boolean;
  /** The product is still being read: the bar keeps its place but nothing can be pressed. */
  inactive?: boolean;
  /** Anchor ref for the footer cart icon used by the add-to-cart fly-in animation. */
  cartIconRef?: Ref<View>;
  /** Incremented when a flying product lands in the footer cart icon to play jelly bounce + ripple + +N. */
  cartPulseKey?: number;
  /** Actual quantity added in the latest cart operation (shown as +N above the cart icon). */
  cartPulseQuantity?: number;
}) {
  const { width, fontScale } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const [settledPulseKey, setSettledPulseKey] = useState(cartPulseKey);
  const [pulseProgress] = useState(() => new Animated.Value(0));
  const [plusOneProgress] = useState(() => new Animated.Value(0));
  const pulsing = cartPulseKey > 0 && cartPulseKey !== settledPulseKey && !reducedMotion;

  useEffect(() => {
    if (!pulsing) return;
    let active = true;
    pulseProgress.setValue(0);
    plusOneProgress.setValue(0);
    const bounceAnim = Animated.timing(pulseProgress, {
      toValue: 1,
      duration: 460,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    const plusAnim = Animated.timing(plusOneProgress, {
      toValue: 1,
      duration: 720,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    bounceAnim.start();
    plusAnim.start(() => {
      if (active) setSettledPulseKey(cartPulseKey);
    });
    return () => {
      active = false;
      bounceAnim.stop();
      plusAnim.stop();
    };
  }, [cartPulseKey, plusOneProgress, pulseProgress, pulsing]);

  const cartBounceStyle = pulsing ? {
    transform: [
      { scale: pulseProgress.interpolate({ inputRange: [0, 0.28, 0.56, 0.78, 1], outputRange: [1, 1.28, 0.9, 1.08, 1] }) },
      { rotate: pulseProgress.interpolate({ inputRange: [0, 0.28, 0.56, 0.78, 1], outputRange: ["0deg", "-7deg", "4deg", "-2deg", "0deg"] }) },
    ],
  } : undefined;
  const rippleStyle = pulsing ? {
    opacity: pulseProgress.interpolate({ inputRange: [0, 0.08, 1], outputRange: [0, 0.65, 0] }),
    transform: [{ scale: pulseProgress.interpolate({ inputRange: [0, 1], outputRange: [0.75, 2.1] }) }],
  } : undefined;
  const plusOneStyle = pulsing ? {
    opacity: plusOneProgress.interpolate({ inputRange: [0, 0.18, 0.75, 1], outputRange: [0, 1, 1, 0] }),
    transform: [
      { translateY: plusOneProgress.interpolate({ inputRange: [0, 0.25, 1], outputRange: [4, -16, -30] }) },
      { scale: plusOneProgress.interpolate({ inputRange: [0, 0.22, 1], outputRange: [0.72, 1.06, 0.92] }) },
    ],
  } : undefined;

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
        {icon === "cart" ? (
          <View ref={cartIconRef} collapsable={false} style={styles.iconFrame}>
            {pulsing ? <Animated.View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.cartRipple, rippleStyle]} /> : null}
            {pulsing ? <Animated.View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.plusOnePill, plusOneStyle]}><Text style={styles.plusOneText}>+{Math.max(1, Math.trunc(cartPulseQuantity || 1))}</Text></Animated.View> : null}
            <Animated.View style={[styles.cartIconInner, cartBounceStyle]}>
              <Image accessible={false} source={utilityAssets[icon]} resizeMode="contain" style={styles.utilityIcon} />
              <View testID="add-cart-plus" accessible={false} style={styles.plusBadge}><Text style={styles.plusMark}>+</Text></View>
            </Animated.View>
          </View>
        ) : (
          <View style={styles.iconFrame}><Image accessible={false} source={utilityAssets[icon]} resizeMode="contain" style={styles.utilityIcon} /></View>
        )}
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
  footer: { flexShrink: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.xs, paddingTop: spacing.xs, paddingBottom: Platform.OS === "android" ? spacing.lg : spacing.sm, gap: spacing.xs, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  footerStacked: { flexDirection: "column", paddingHorizontal: spacing.sm },
  utilities: { flexDirection: "row" }, utilitiesStacked: { width: "100%" },
  utility: { minWidth: touchTargets.minimum, minHeight: 54, justifyContent: "center", alignItems: "center", gap: 2 },
  iconFrame: { width: 24, height: 22, justifyContent: "center", alignItems: "center" },
  cartIconInner: { width: 24, height: 22, justifyContent: "center" },
  cartRipple: { position: "absolute", width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: "rgba(17,17,17,0.36)" },
  plusOnePill: { position: "absolute", top: -6, paddingHorizontal: 6, paddingVertical: 1, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, shadowColor: "#000000", shadowOpacity: 0.14, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  plusOneText: { fontSize: 11, lineHeight: 14, fontWeight: "800", color: colors.ink },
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
