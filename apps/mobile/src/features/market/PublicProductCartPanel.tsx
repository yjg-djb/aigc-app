import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import type { PublicProduct, PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { CartMutationFeedbackView } from "../commerce/CartMutationFeedback.tsx";
import type { usePublicProductCart } from "./usePublicProductCart.ts";

type Controller = ReturnType<typeof usePublicProductCart>;

export function PublicProductCartPanel({ controller, onOpenAccount, onOpenCart, onRefreshProduct, product }: {
  readonly controller: Controller;
  readonly onOpenAccount: () => void;
  readonly onOpenCart: () => void;
  readonly onRefreshProduct: () => void;
  readonly product: PublicProduct;
}) {
  const locked = controller.mutation.busy || controller.mutation.canRetrySameKey;
  const action = resolveAction(controller, onOpenAccount, onOpenCart, onRefreshProduct);

  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>加入真实购物车</Text>
      <Text style={styles.body}>选择服务端规格后写入；只有幂等回执匹配且权威购物车重读一致，才会显示成功。</Text>

      {product.variants.length
        ? <View accessibilityRole="radiogroup" style={styles.variants}>
            {product.variants.map((variant) => <VariantChoice disabled={locked || variant.stock < 1} key={variant.id} selected={controller.selectedVariantId === variant.id} variant={variant} currency={product.currency} onSelect={() => controller.selectVariant(variant)} />)}
          </View>
        : <View accessibilityLabel="基础规格已选中" style={styles.baseVariant}><Text style={styles.baseVariantTitle}>基础规格</Text><Text style={styles.baseVariantBody}>该商品没有独立规格，按商品基础价格加入。</Text></View>}

      <CartMutationFeedbackView feedback={controller.mutation.feedback} onAuthenticate={() => void controller.authenticate()} onRetry={() => void controller.retryMutation()} />
      <Text accessibilityLiveRegion="polite" style={styles.status}>{action.status}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={action.hint}
        accessibilityState={{ busy: controller.mutation.busy, disabled: action.disabled }}
        disabled={action.disabled}
        onPress={action.onPress}
        style={({ pressed }) => [styles.action, action.secondary && styles.actionSecondary, action.disabled && styles.disabled, pressed && !action.disabled && styles.pressed]}
      >
        {controller.mutation.busy ? <ActivityIndicator accessibilityLabel="正在加入购物车并重读" color={colors.inverse} /> : null}
        <Text style={[styles.actionText, action.secondary && styles.actionTextSecondary]}>{action.label}</Text>
      </Pressable>
      <Text style={styles.boundary}>结算、订单创建与支付仍未开放；本步骤不会扣款或生成订单。</Text>
    </View>
  );
}

function VariantChoice({ variant, currency, disabled, selected, onSelect }: {
  readonly variant: PublicProductVariant;
  readonly currency: string;
  readonly disabled: boolean;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const attributes = Object.values(variant.attributes).join(" · ") || "标准规格";
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityHint={variant.stock > 0 ? `选择后按${formatAmount(variant.price, currency)}加入购物车` : "该规格当前缺货"}
      accessibilityLabel={`${variant.name}，${attributes}，${formatAmount(variant.price, currency)}，${variant.stock > 0 ? `库存${variant.stock}` : "缺货"}`}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onSelect}
      style={({ pressed }) => [styles.variant, selected && styles.variantSelected, disabled && styles.disabled, pressed && !disabled && styles.pressed]}
    >
      <View style={styles.variantCopy}><Text style={styles.variantName}>{variant.name}</Text><Text style={styles.variantMeta}>{attributes}</Text></View>
      <View style={styles.variantRight}><Text style={styles.variantPrice}>{formatAmount(variant.price, currency)}</Text><Text style={styles.variantStock}>{variant.stock > 0 ? `${selected ? "已选择 · " : ""}库存 ${variant.stock}` : "暂时缺货"}</Text></View>
    </Pressable>
  );
}

function resolveAction(controller: Controller, onOpenAccount: () => void, onOpenCart: () => void, onRefreshProduct: () => void): {
  readonly label: string;
  readonly status: string;
  readonly hint: string;
  readonly disabled: boolean;
  readonly secondary: boolean;
  readonly onPress: () => void;
} {
  const noAction = () => undefined;
  const state = controller.cart.state;
  if (state.status === "loading") return { label: "正在核对购物车…", status: "正在读取当前账号的权威购物车。", hint: "请等待服务端读取完成", disabled: true, secondary: false, onPress: noAction };
  if (state.status === "authentication-required") return { label: "安全登录后加购", status: state.message, hint: "完成登录后会重新读取购物车，不会自动提交商品", disabled: controller.sessionBusy, secondary: false, onPress: () => void controller.authenticate() };
  if (state.status === "offline") return { label: "恢复网络后重新读取", status: `${state.message} 未使用本地购物车替代。`, hint: "重新读取服务端购物车", disabled: false, secondary: true, onPress: controller.cart.retry };
  if (state.status === "error") return state.retryable
    ? { label: "重新读取购物车", status: state.message, hint: "重试服务端购物车读取", disabled: false, secondary: true, onPress: controller.cart.retry }
    : { label: "检查账号中心", status: state.message, hint: "打开账号中心检查安全会话", disabled: false, secondary: true, onPress: onOpenAccount };
  if (!controller.selectionReady) return { label: "请先选择有库存的规格", status: "必须明确选择一个可售规格，才会开放写入。", hint: "先从上方规格列表选择", disabled: true, secondary: false, onPress: noAction };
  if (controller.mutation.canRetrySameKey) return { label: "请先处理尚未确认的写入", status: "操作结果尚未确认，规格已锁定；请使用上方同键重试。", hint: "先处理上方失败恢复操作", disabled: true, secondary: false, onPress: noAction };
  if (controller.existingItem) return { label: "查看购物车并调整数量", status: `该规格已在购物车，当前数量 ${controller.existingItem.quantity}；不会重复创建条目。`, hint: "打开权威购物车修改已有条目", disabled: false, secondary: true, onPress: onOpenCart };
  if (controller.mutation.feedback.status === "failure" && controller.mutation.feedback.retryPolicy === "refresh") {
    return { label: "重新读取商品详情", status: "购物车已重读；请再核对服务端规格、库存和价格后重新选择。", hint: "重新读取服务端商品详情", disabled: false, secondary: true, onPress: onRefreshProduct };
  }
  return { label: controller.mutation.busy ? "加入并重读中…" : "加入购物车", status: "当前购物车已完成服务端读取，可以安全发起一次新增。", hint: "写入后重新读取服务端购物车并核对结果", disabled: controller.mutation.busy, secondary: false, onPress: () => void controller.add() };
}

function formatAmount(amount: number, currency: string): string {
  const formatted = amount.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  return currency === "CNY" ? `¥${formatted}` : `${currency} ${formatted}`;
}

const styles = StyleSheet.create({
  card: { marginTop: spacing.md, padding: spacing.md, gap: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface },
  title: { ...typography.heading, color: colors.ink },
  body: { ...typography.body, color: colors.secondaryInk },
  variants: { gap: spacing.xs },
  variant: { minHeight: 70, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.raisedSurface, padding: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.md },
  variantSelected: { borderWidth: 2, borderColor: colors.teal, backgroundColor: colors.infoSoft },
  variantCopy: { flex: 1, minWidth: 0 },
  variantName: { ...typography.label, color: colors.ink },
  variantMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  variantRight: { alignItems: "flex-end" },
  variantPrice: { ...typography.label, color: colors.ink },
  variantStock: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  baseVariant: { minHeight: 64, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.teal, backgroundColor: colors.infoSoft, padding: spacing.sm, justifyContent: "center" },
  baseVariantTitle: { ...typography.label, color: colors.ink },
  baseVariantBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  status: { ...typography.small, color: colors.secondaryInk },
  action: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center" },
  actionSecondary: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.softFill },
  actionText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  actionTextSecondary: { color: colors.ink },
  boundary: { ...typography.utility, color: colors.muted },
  disabled: { opacity: 0.42 },
  pressed: { opacity: 0.68 },
});
