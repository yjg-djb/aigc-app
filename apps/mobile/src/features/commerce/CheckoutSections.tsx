import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { AppIcon } from "../../shared/ui/AppIcon";

import { commerceOrderStatusLabel, commercePaymentStatusLabel, formatCommerceDate, formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import type { CommerceAddress, CommerceCartItem, CommerceCheckoutPreflight, CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

function ChoiceMark({ selected }: { readonly selected: boolean }) {
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.choiceMark, selected && styles.choiceMarkSelected]}><Text style={[styles.choiceMarkText, selected && styles.choiceMarkTextSelected]}>{selected ? "已选" : "选择"}</Text></View>;
}

export function CheckoutAddressSection({ addresses, selectedId, disabled, onSelect, onManage }: {
  readonly addresses: readonly CommerceAddress[];
  readonly selectedId: string | null;
  readonly disabled: boolean;
  readonly onSelect: (id: string) => void;
  readonly onManage?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const current = addresses.find(address => address.id === selectedId);
  return (
    <>
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>收货地址</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="选择收货地址" disabled={disabled} accessibilityState={{ disabled }} onPress={() => setVisible(true)} style={styles.choiceCard}>
        <View style={styles.choiceCopy}><Text style={styles.choiceTitle}>{current ? `${current.recipient} · ${current.phone}` : "选择收货地址"}</Text>{current ? <Text style={styles.choiceBody}>{current.province}{current.city}{current.district}{current.detail}</Text> : null}</View><AppIcon name="chevron-right" size={18} color={colors.muted} />
      </Pressable>
    </View>
    <ConsumerSheet visible={visible} title="选择收货地址" onClose={() => setVisible(false)}>
      <ScrollView contentContainerStyle={styles.addressChoices}>
      {addresses.map((address) => {
        const selected = address.id === selectedId;
        return (
          <Pressable
            accessibilityHint="选择本次订单的收货地址"
            accessibilityLabel={`${address.recipient}，${address.phone}，${address.province}${address.city}${address.district}${address.detail}`}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            key={address.id}
            onPress={() => { onSelect(address.id); setVisible(false); }}
            style={({ pressed }) => [styles.choiceCard, selected && styles.choiceCardSelected, disabled && styles.disabled, pressed && !disabled && styles.pressed]}
          >
            <View style={styles.choiceCopy}>
              <Text style={styles.choiceTitle}>{address.recipient} · {address.phone}</Text>
              <Text style={styles.choiceBody}>{address.province}{address.city}{address.district}{address.detail}</Text>
              {address.isDefault ? <Text style={styles.versionText}>默认地址</Text> : null}
            </View>
            <ChoiceMark selected={selected} />
          </Pressable>
        );
      })}
      {onManage ? <Pressable accessibilityRole="button" onPress={() => { setVisible(false); onManage(); }} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>管理收货地址</Text></Pressable> : null}
      </ScrollView>
    </ConsumerSheet>
    </>
  );
}

export function CheckoutCartVersionSection({ items, selectedIds, cartVersionSelected, disabled, onToggleItem, onToggleCartVersion }: {
  readonly items: readonly CommerceCartItem[];
  readonly selectedIds: ReadonlySet<string>;
  readonly cartVersionSelected: boolean;
  readonly disabled: boolean;
  readonly onToggleItem: (id: string) => void;
  readonly onToggleCartVersion: () => void;
}) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>确认商品</Text>
      <Text style={styles.sectionBody}>请选择本次购买的商品，并确认当前数量与价格。</Text>
      <Pressable
        accessibilityHint="确认使用当前商品数量和价格"
        accessibilityLabel="确认当前购物车"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: cartVersionSelected, disabled }}
        disabled={disabled}
        onPress={onToggleCartVersion}
        style={({ pressed }) => [styles.choiceCard, cartVersionSelected && styles.choiceCardSelected, disabled && styles.disabled, pressed && !disabled && styles.pressed]}
      >
        <View style={styles.choiceCopy}>
          <Text style={styles.choiceTitle}>确认当前购物车</Text>
          <Text style={styles.choiceBody}>{items.length} 件商品</Text>
        </View>
        <ChoiceMark selected={cartVersionSelected} />
      </Pressable>
      {items.map((item) => {
        const selected = selectedIds.has(item.id);
        return (
          <Pressable
            accessibilityHint="选择本次购买的商品"
            accessibilityLabel={`${item.product?.name ?? "商品信息不可用"}，数量${item.quantity}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected, disabled: disabled || !item.product?.priceVersion }}
            disabled={disabled || !item.product?.priceVersion}
            key={item.id}
            onPress={() => onToggleItem(item.id)}
            style={({ pressed }) => [styles.itemCard, selected && styles.choiceCardSelected, (disabled || !item.product?.priceVersion) && styles.disabled, pressed && !disabled && styles.pressed]}
          >
            <View style={styles.choiceCopy}>
              <Text style={styles.choiceTitle}>{item.product?.name ?? "商品信息暂不可用"}</Text>
              <Text style={styles.choiceBody}>数量 {item.quantity} · {item.variantId ? "已选规格" : "基础规格"}</Text>
              <Text style={styles.versionText}>{item.product ? `参考价 ${formatCommerceMoney(item.product.basePrice, item.product.currency)}` : "价格暂不可用"}</Text>
            </View>
            <ChoiceMark selected={selected} />
          </Pressable>
        );
      })}
    </View>
  );
}

export function CheckoutPreflightSection({ preflight, requestId }: {
  readonly preflight: CommerceCheckoutPreflight;
  readonly requestId: string;
}) {
  return (
    <View accessibilityLiveRegion={preflight.ready ? "polite" : "assertive"} accessibilityRole={preflight.ready ? "summary" : "alert"} style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>订单金额</Text>
      <Text style={styles.resultTitle}>{preflight.ready ? "商品与价格已确认" : "请检查商品或收货信息"}</Text>
      <Text style={styles.sectionBody}>更新于 {formatCommerceDate(preflight.checkedAt)}</Text>
      {preflight.lines.map((line) => (
        <View key={line.key} style={styles.resultLine}>
          <Text style={styles.resultLineTitle}>{line.status === "ready" ? "已确认" : "需处理"} · 数量 {line.quantity}</Text>
          <Text style={styles.choiceBody}>{line.message ?? (line.priceVersion ? "价格已确认" : "价格暂不可用")}</Text>
          {line.code ? <Text selectable style={styles.versionText}>代码：{line.code}</Text> : null}
        </View>
      ))}
      <View style={styles.amounts}>
        <Amount label="商品金额" value={formatCommerceMoney(preflight.subtotal, preflight.currency)} />
        <Amount label="运费" value={formatCommerceMoney(preflight.shippingFee, preflight.currency)} />
        <Amount emphasized label="合计" value={formatCommerceMoney(preflight.total, preflight.currency)} />
      </View>
      <></>
    </View>
  );
}

export function CheckoutFailureSection({ message, code, requestId, retryLabel, busy, onRetry }: {
  readonly message: string;
  readonly code: string;
  readonly requestId: string | null;
  readonly retryLabel: string;
  readonly busy: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.section, styles.failure]}>
      <Text style={styles.resultTitle}>当前结果未确认</Text>
      <Text style={styles.sectionBody}>{message}</Text>
      <Text selectable style={styles.requestId}>错误代码：{code}{requestId ? ` · 请求/追踪标识：${requestId}` : ""}</Text>
      <Pressable accessibilityHint="按当前恢复策略继续，不会伪造成功状态" accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={onRetry} style={({ pressed }) => [styles.secondaryButton, busy && styles.disabled, pressed && !busy && styles.pressed]}>
        {busy ? <ActivityIndicator accessibilityLabel="正在重试" color={colors.ink} /> : <Text style={styles.secondaryButtonText}>{retryLabel}</Text>}
      </Pressable>
    </View>
  );
}

export function CheckoutSuccessSection({ order, requestId, replayed, onOpenOrder }: {
  readonly order: CommerceOrder;
  readonly requestId: string;
  readonly replayed: boolean;
  readonly onOpenOrder: () => void;
}) {
  const copy = zhCN.checkoutConfirmation;
  return (
    <View accessibilityLiveRegion="polite" accessibilityRole="summary" style={styles.successRoot}>
      <View style={styles.statusMark}><Text style={styles.statusMarkText}>{commerceOrderStatusLabel[order.status]}</Text></View>
      <Text accessibilityRole="header" style={styles.successTitle}>{copy.title}</Text>
      <Text style={styles.successBody}>{copy.body}</Text>
      {order.status === "cancelled" && ["paid", "refunding", "refunded"].includes(order.paymentStatus) ? <Text style={styles.successBody}>{copy.cancelledPayment}</Text> : null}
      <View style={styles.successCard}>
        <Amount label={copy.number} value={order.number} />
        <Amount label={copy.orderStatus} value={commerceOrderStatusLabel[order.status]} />
        <Amount label={copy.paymentStatus} value={commercePaymentStatusLabel[order.paymentStatus]} />
        {order.status === "pending_payment" && order.paymentStatus === "unpaid" && order.paymentDueAt ? <Amount label={copy.reservedUntil} value={formatCommerceDate(order.paymentDueAt)} /> : null}
        <Amount emphasized label={copy.amount} value={formatCommerceMoney(order.total, order.currency)} />
        <Amount label={copy.updatedAt} value={formatCommerceDate(order.updatedAt)} />
      </View>
      <></>
      <Pressable accessibilityHint={copy.openHint} accessibilityRole="button" onPress={onOpenOrder} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}><Text style={styles.primaryButtonText}>{copy.open}</Text></Pressable>
    </View>
  );
}

function Amount({ label, value, emphasized = false }: { readonly label: string; readonly value: string; readonly emphasized?: boolean }) {
  return <View style={styles.amountRow}><Text style={[styles.amountLabel, emphasized && styles.amountStrong]}>{label}</Text><Text selectable style={[styles.amountValue, emphasized && styles.amountStrong]}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  addressChoices: { padding: spacing.md, gap: spacing.md },
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, ...shadows.card },
  sectionTitle: { ...typography.heading, color: colors.ink },
  sectionBody: { ...typography.body, color: colors.muted },
  choiceCard: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, padding: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  itemCard: { minHeight: 84, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, padding: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  choiceCardSelected: { borderWidth: 2, borderColor: colors.ink },
  choiceCopy: { flex: 1, minWidth: 0 },
  choiceTitle: { ...typography.heading, color: colors.ink },
  choiceBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  versionText: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  choiceMark: { minWidth: 46, minHeight: 30, paddingHorizontal: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  choiceMarkSelected: { backgroundColor: colors.ink },
  choiceMarkText: { ...typography.utility, color: colors.muted, fontWeight: "700" },
  choiceMarkTextSelected: { color: colors.inverse },
  resultTitle: { ...typography.heading, color: colors.ink },
  resultLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.sm },
  resultLineTitle: { ...typography.label, color: colors.ink },
  amounts: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.xs },
  amountRow: { minHeight: 34, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  amountLabel: { ...typography.body, color: colors.muted },
  amountValue: { ...typography.body, color: colors.ink, textAlign: "right", flexShrink: 1 },
  amountStrong: { color: colors.ink, fontWeight: "800" },
  requestId: { ...typography.utility, color: colors.muted },
  failure: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.rose },
  secondaryButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  secondaryButtonText: { ...typography.label, color: colors.ink, textAlign: "center" },
  successRoot: { padding: spacing.xl, alignItems: "center" },
  statusMark: { minWidth: 76, minHeight: 76, borderRadius: 38, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  statusMarkText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  successTitle: { ...typography.title, color: colors.ink, marginTop: spacing.lg, textAlign: "center" },
  successBody: { ...typography.body, color: colors.muted, marginTop: spacing.sm, textAlign: "center" },
  successCard: { alignSelf: "stretch", borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, marginTop: spacing.lg, ...shadows.card },
  primaryButton: { alignSelf: "stretch", minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, marginTop: spacing.lg, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.4 },
});
