import { useLayoutEffect, useRef } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";

import type { PublicProduct, PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { CartMutationFeedbackView } from "../commerce/CartMutationFeedback.tsx";
import type { usePublicProductCart } from "./usePublicProductCart.ts";
import { formatMoney } from "../../shared/commerce/money.ts";

type Controller = ReturnType<typeof usePublicProductCart>;

export function PublicProductCartPanel({ controller, onOpenAccount, onBuyNow, onRefreshProduct, onAdded, product, purchaseMode = false, pendingLabel = "请选择规格", quantity = 1, maxQuantity = 99, onChangeQuantity }: {
  readonly controller: Controller;
  readonly onOpenAccount: () => void;
  readonly onBuyNow: () => void;
  readonly onRefreshProduct: () => void;
  readonly onAdded?: (quantity: number) => void;
  readonly product: PublicProduct;
  readonly purchaseMode?: boolean;
  /** Names what is still missing, such as 请选择尺码. */
  readonly pendingLabel?: string;
  readonly quantity?: number;
  readonly maxQuantity?: number;
  readonly onChangeQuantity?: (quantity: number) => void;
}) {
  const purchasing = useRef(false);
  useLayoutEffect(() => { purchasing.current = false; }, [product.id, controller.sessionBinding, controller.selectedVariantId, purchaseMode]);
  const purchase = () => {
    if (purchasing.current || !controller.authenticated || !controller.selectionReady || controller.mutation.busy || controller.mutation.canRetrySameKey) return;
    purchasing.current = true;
    onBuyNow();
  };
  const action = resolveAction(controller, onOpenAccount, onBuyNow, onRefreshProduct, onAdded, purchaseMode, pendingLabel, quantity);
  const showQuantity = Boolean(onChangeQuantity && controller.selectionReady && (purchaseMode || (!controller.existingItem && !controller.customizationConflict)));
  const stepperLocked = controller.mutation.busy || controller.mutation.canRetrySameKey;

  return (
    <View style={styles.card}>
      {product.variants.length === 0
        ? <View accessibilityLabel="基础规格已选中" style={styles.baseVariant}><Text style={styles.baseVariantTitle}>基础规格</Text></View>
        : null}

      {showQuantity && onChangeQuantity ? (
        <View style={styles.quantityRow}>
          <Text style={styles.quantityLabel}>购买数量</Text>
          <View style={styles.quantityStepper}>
            <Pressable accessibilityRole="button" accessibilityLabel="减少购买数量" accessibilityState={{ disabled: stepperLocked || quantity <= 1 }}
              disabled={stepperLocked || quantity <= 1} onPress={() => onChangeQuantity(Math.max(1, quantity - 1))}
              style={({ pressed }) => [styles.quantityButton, (stepperLocked || quantity <= 1) && styles.disabled, pressed && styles.pressed]}>
              <Text style={styles.quantitySign}>−</Text>
            </Pressable>
            <Text accessibilityLabel={`购买数量 ${quantity}`} style={styles.quantityValue}>{quantity}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="增加购买数量" accessibilityState={{ disabled: stepperLocked || quantity >= maxQuantity }}
              disabled={stepperLocked || quantity >= maxQuantity} onPress={() => onChangeQuantity(Math.min(maxQuantity, quantity + 1))}
              style={({ pressed }) => [styles.quantityButton, (stepperLocked || quantity >= maxQuantity) && styles.disabled, pressed && styles.pressed]}>
              <Text style={styles.quantitySign}>＋</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {!purchaseMode ? <CartMutationFeedbackView feedback={controller.mutation.feedback} onAuthenticate={() => void controller.authenticate()} onRetry={() => void controller.retryMutation().then((outcome) => { if (outcome === "success") onAdded?.(quantity); })} /> : null}
      {(!purchaseMode && (controller.cart.state.status === "error" || controller.cart.state.status === "offline" || controller.customizationConflict)) || controller.mutation.canRetrySameKey ? <Text accessibilityLiveRegion="polite" style={styles.status}>{action.status}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityHint={action.hint}
        accessibilityState={{ busy: controller.mutation.busy, disabled: action.disabled }}
        disabled={action.disabled}
        onPress={action.purchase ? purchase : action.onPress}
        style={({ pressed }) => [styles.action, action.secondary && styles.actionSecondary, action.disabled && styles.disabled, pressed && !action.disabled && styles.pressed]}
      >
        {controller.mutation.busy ? <ActivityIndicator accessibilityLabel="正在加入购物车" color={colors.inverse} /> : null}
        <Text style={[styles.actionText, action.secondary && styles.actionTextSecondary]}>{action.label}</Text>
      </Pressable>

    </View>
  );
}

export function PublicProductVariantChoice({ variant, currency, disabled, selected, onSelect }: {
  readonly variant: PublicProductVariant;
  readonly currency: string;
  readonly disabled: boolean;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const attributes = Object.values(variant.attributes).join(" · ") || "标准规格";
  const stockSuffix = variant.stock <= 0 ? "暂时缺货" : variant.stock <= 10 ? `仅剩 ${variant.stock} 件` : variant.stock <= 99 ? `库存 ${variant.stock} 件` : "";
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityHint={variant.stock > 0 ? `选择该规格，${formatAmount(variant.price, currency)}` : "该规格当前缺货"}
      accessibilityLabel={`${variant.name}，${attributes}，${formatAmount(variant.price, currency)}${stockSuffix ? `，${stockSuffix}` : ""}`}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onSelect}
      style={({ pressed }) => [styles.variant, selected && styles.variantSelected, disabled && styles.disabled, pressed && !disabled && styles.pressed]}
    >
      <View style={styles.variantCopy}><Text style={styles.variantName}>{variant.name}</Text><Text style={styles.variantMeta}>{attributes}</Text></View>
      <View style={styles.variantRight}><Text style={styles.variantPrice}>{formatAmount(variant.price, currency)}</Text>{stockSuffix || selected ? <Text style={styles.variantStock}>{variant.stock > 0 ? [selected ? "已选择" : "", stockSuffix].filter(Boolean).join(" · ") : "暂时缺货"}</Text> : null}</View>
    </Pressable>
  );
}

function resolveAction(controller: Controller, onOpenAccount: () => void, onBuyNow: () => void, onRefreshProduct: () => void, onAdded: ((quantity: number) => void) | undefined, purchaseMode: boolean, pendingLabel: string, quantity: number): {
  readonly label: string;
  readonly status: string;
  readonly hint: string;
  readonly disabled: boolean;
  readonly secondary: boolean;
  readonly purchase?: boolean;
  readonly onPress: () => void;
} {
  const noAction = () => undefined;
  const state = controller.cart.state;
  if (purchaseMode) {
    if (!controller.authenticated) return { label: "登录并继续", status: "", hint: "登录后继续购买", disabled: controller.sessionBusy, secondary: false, onPress: () => void controller.authenticate() };
    if (!controller.selectionReady) return { label: pendingLabel, status: "", hint: "先选择商品规格", disabled: true, secondary: false, onPress: noAction };
    if (controller.mutation.canRetrySameKey) return { label: "请先确认加购结果", status: "请返回加购页面确认上次结果。", hint: "上次加购尚未确认", disabled: true, secondary: false, onPress: noAction };
    return { label: copy.continuePurchase, status: "", hint: copy.purchaseHint, disabled: controller.mutation.busy, secondary: false, purchase: true, onPress: onBuyNow };
  }
  if (state.status === "loading") return { label: "正在核对购物车…", status: "正在读取当前账号的权威购物车。", hint: "请等待服务端读取完成", disabled: true, secondary: false, onPress: noAction };
  if (state.status === "authentication-required") return { label: "登录并继续", status: state.message, hint: "完成登录后会重新读取购物车，不会自动提交商品", disabled: controller.sessionBusy, secondary: false, onPress: () => void controller.authenticate() };
  if (state.status === "offline") return { label: "恢复网络后重新读取", status: `${state.message}`, hint: "重新读取服务端购物车", disabled: false, secondary: true, onPress: controller.cart.retry };
  if (state.status === "error") return state.retryable
    ? { label: "重新读取购物车", status: state.message, hint: "重试服务端购物车读取", disabled: false, secondary: true, onPress: controller.cart.retry }
    : { label: "检查账号中心", status: state.message, hint: "打开账号中心检查安全会话", disabled: false, secondary: true, onPress: onOpenAccount };
  if (!controller.selectionReady) return { label: pendingLabel, status: "必须明确选择一个可售规格，才会开放写入。", hint: "先从上方规格列表选择", disabled: true, secondary: false, onPress: noAction };
  if (controller.mutation.canRetrySameKey) return { label: "请先确认加购结果", status: "加购结果待确认，请在上方重试。", hint: "先处理上方失败恢复操作", disabled: true, secondary: false, onPress: noAction };
  if (controller.customizationConflict) return { label: copy.customizationConflict, status: copy.customizationConflictHint, hint: copy.customizationConflictHint, disabled: true, secondary: false, onPress: noAction };
  if (controller.existingItem) return { label: copy.added, status: "", hint: copy.added, disabled: true, secondary: true, onPress: noAction };
  if (controller.mutation.feedback.status === "failure" && controller.mutation.feedback.retryPolicy === "refresh") {
    return { label: "重新读取商品详情", status: "请重新核对规格、库存和价格。", hint: "重新读取服务端商品详情", disabled: false, secondary: true, onPress: onRefreshProduct };
  }
  return { label: controller.mutation.busy ? "正在加入…" : purchaseMode ? copy.continuePurchase : copy.add, status: "购物车已更新。", hint: purchaseMode ? copy.purchaseHint : "加入购物车并确认结果", disabled: controller.mutation.busy, secondary: false, onPress: () => { void controller.add(quantity).then(outcome => { if (outcome === "success") onAdded?.(quantity); }); } };
}

function formatAmount(amount: number, currency: string): string {
  return formatMoney(amount, currency);
}

const styles = StyleSheet.create({
  card: { marginTop: spacing.md, padding: spacing.md, gap: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface },
  title: { ...typography.heading, color: colors.ink },
  body: { ...typography.body, color: colors.secondaryInk },
  variant: { minHeight: 70, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.raisedSurface, padding: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.md },
  variantSelected: { borderWidth: 2, borderColor: colors.ink, backgroundColor: colors.softFill },
  variantCopy: { flex: 1, minWidth: 0 },
  variantName: { ...typography.label, color: colors.ink },
  variantMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  variantRight: { alignItems: "flex-end" },
  variantPrice: { ...typography.label, color: colors.ink },
  variantStock: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  baseVariant: { minHeight: 64, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.teal, backgroundColor: colors.infoSoft, padding: spacing.sm, justifyContent: "center" },
  baseVariantTitle: { ...typography.label, color: colors.ink },
  baseVariantBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  quantityRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  quantityLabel: { ...typography.label, color: colors.ink },
  quantityStepper: { flexDirection: "row", alignItems: "center", borderRadius: radii.sm, backgroundColor: colors.raisedSurface },
  quantityButton: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  quantitySign: { ...typography.heading, color: colors.ink },
  quantityValue: { minWidth: 28, ...typography.label, color: colors.ink, textAlign: "center" },
  status: { ...typography.small, color: colors.secondaryInk },
  action: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center" },
  actionSecondary: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.softFill },
  actionText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  actionTextSecondary: { color: colors.ink },
  boundary: { ...typography.utility, color: colors.muted },
  disabled: { opacity: 0.42 },
  pressed: { opacity: 0.68 },
});
