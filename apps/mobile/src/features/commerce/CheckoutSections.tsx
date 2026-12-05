import type { CheckoutDisplayItem } from "../../shared/commerce/directPurchase.ts";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { checkoutCopy } from "../../shared/messages/checkout.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { AppIcon } from "../../shared/ui/AppIcon";

import { commerceOrderStatusLabel, commercePaymentStatusLabel, formatCommerceDate, formatCommerceMoney, maskPhone } from "../../shared/commerce/commercePresentation.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import type { CommerceAddress, CommerceCheckoutPreflight, CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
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
  if (!addresses.length) {
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>收货地址</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="添加收货地址" disabled={disabled || !onManage} accessibilityState={{ disabled: disabled || !onManage }}
          onPress={() => onManage?.()} style={({ pressed }) => [styles.emptyAddressCard, pressed && !disabled && styles.pressed]}>
          <View style={styles.choiceCopy}>
            <Text style={styles.choiceTitle}>＋ 添加收货地址</Text>
            <Text style={styles.choiceBody}>添加收货地址后即可核对金额并下单</Text>
          </View>
          <AppIcon name="chevron-right" size={18} color={colors.muted} />
        </Pressable>
      </View>
    );
  }
  return (
    <>
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>收货地址</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="选择收货地址" disabled={disabled} accessibilityState={{ disabled }} onPress={() => setVisible(true)} style={styles.choiceCard}>
        <View style={styles.choiceCopy}><Text style={styles.choiceTitle}>{current ? `${current.recipient} · ${maskPhone(current.phone)}` : "选择收货地址"}</Text>{current ? <Text style={styles.choiceBody}>{current.province}{current.city}{current.district}{current.detail}</Text> : null}</View><AppIcon name="chevron-right" size={18} color={colors.muted} />
      </Pressable>
    </View>
    <ConsumerSheet visible={visible} title="选择收货地址" onClose={() => setVisible(false)}>
      <ScrollView contentContainerStyle={styles.addressChoices}>
      {addresses.map((address) => {
        const selected = address.id === selectedId;
        return (
          <Pressable
            accessibilityHint="选择本次订单的收货地址"
            accessibilityLabel={`${address.recipient}，${maskPhone(address.phone)}，${address.province}${address.city}${address.district}${address.detail}`}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            key={address.id}
            onPress={() => { onSelect(address.id); setVisible(false); }}
            style={({ pressed }) => [styles.choiceCard, selected && styles.choiceCardSelected, disabled && styles.disabled, pressed && !disabled && styles.pressed]}
          >
            <View style={styles.choiceCopy}>
              <Text style={styles.choiceTitle}>{address.recipient} · {maskPhone(address.phone)}</Text>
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

export function CheckoutProductsSection({ items, preflight, checking = false }: {
  readonly items: readonly CheckoutDisplayItem[]; readonly preflight?: CommerceCheckoutPreflight; readonly checking?: boolean;
}) {
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.sectionTitle}>{checkoutCopy.products}</Text>
    {items.map(item => {
      const line = preflight?.lines.find(value => value.productId === item.productId && value.variantId === item.variantId);
      return <View key={`${item.productId}:${item.variantId ?? "base"}`} style={styles.itemCard}>
        {item.product?.coverUrl ? <RemoteImage uri={item.product.coverUrl} label={item.product.name} usage="thumbnail" style={styles.productImage} />
          : <View style={[styles.productImage, styles.productPlaceholder]}><OutlineIcon name="package" size={24} color={colors.muted} /></View>}
        <View style={styles.choiceCopy}>
          <Text style={styles.choiceTitle}>{item.product?.name ?? checkoutCopy.productUnavailable}</Text>
          {item.variantLabel ? <Text style={styles.choiceBody}>{item.variantLabel}</Text> : null}
          <Text style={styles.choiceBody}>{checkoutCopy.quantity(item.quantity)}</Text>
          <Text style={styles.choiceBody}>{line?.unitPrice !== null && line?.unitPrice !== undefined
            ? formatCommerceMoney(line.unitPrice, preflight!.currency) : checking ? checkoutCopy.checking : item.product ? formatCommerceMoney(item.product.basePrice, item.product.currency) : checkoutCopy.quoteUnavailable}</Text>
        </View>
      </View>;
    })}
  </View>;
}

export function CheckoutPreflightSection({ preflight }: { readonly preflight: CommerceCheckoutPreflight }) {
  return <View accessibilityLiveRegion={preflight.ready ? "polite" : "assertive"} accessibilityRole={preflight.ready ? "summary" : "alert"} style={styles.section}>
    {!preflight.ready ? <Text style={styles.resultTitle}>{checkoutCopy.checkItems}</Text> : null}
    {preflight.lines.filter(line => line.status !== "ready").map(line => <View key={line.key} style={styles.resultLine}>
      <Text style={styles.choiceBody}>{line.message ?? checkoutCopy.productUnavailable}</Text>
    </View>)}
    <Amount label={checkoutCopy.subtotal} value={formatCommerceMoney(preflight.subtotal, preflight.currency)} />
    <Amount label={checkoutCopy.shipping} value={formatCommerceMoney(preflight.shippingFee, preflight.currency)} />
    <Amount emphasized label={checkoutCopy.total} value={formatCommerceMoney(preflight.total, preflight.currency)} />
  </View>;
}

export function CheckoutFailureSection({ title, message, code, requestId, retryLabel, busy, onRetry }: {
  readonly title: string;
  readonly message: string;
  readonly code: string;
  readonly requestId: string | null;
  readonly retryLabel: string;
  readonly busy: boolean;
  readonly onRetry: () => void;
}) {
  const [detailsVisible, setDetailsVisible] = useState(false);
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.section, styles.failure]}>
      <Text style={styles.resultTitle}>{title}</Text>
      <Text style={styles.sectionBody}>{message}</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: detailsVisible }} onPress={() => setDetailsVisible(value => !value)} style={styles.detailsButton}>
        <Text style={styles.sectionBody}>{detailsVisible ? checkoutCopy.hideProblemDetails : checkoutCopy.problemDetails}</Text>
      </Pressable>
      {detailsVisible ? <Text selectable style={styles.requestId}>错误代码：{code}{requestId ? ` · 请求标识：${requestId}` : ""}</Text> : null}
      <Pressable accessibilityHint={checkoutCopy.recoveryHint} accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={onRetry} style={({ pressed }) => [styles.secondaryButton, busy && styles.disabled, pressed && !busy && styles.pressed]}>
        {busy ? <ActivityIndicator accessibilityLabel={checkoutCopy.retrying} color={colors.ink} /> : <Text style={styles.secondaryButtonText}>{retryLabel}</Text>}
      </Pressable>
    </View>
  );
}

export function CheckoutSuccessSection({ order, onOpenOrder }: {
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
  detailsButton: { minHeight: touchTargets.minimum, justifyContent: "center", alignSelf: "flex-start", paddingVertical: spacing.xs },
  addressChoices: { padding: spacing.md, gap: spacing.md },
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.sm, ...shadows.card },
  sectionTitle: { ...typography.heading, color: colors.ink },
  sectionBody: { ...typography.body, color: colors.muted },
  choiceCard: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, padding: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  emptyAddressCard: { minHeight: 64, borderRadius: radii.md, borderWidth: 1, borderStyle: "dashed", borderColor: colors.strongLine, backgroundColor: colors.raisedSurface, padding: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  productImage: { width: 72, height: 80, borderRadius: radii.xs, backgroundColor: colors.softFill },
  productPlaceholder: { alignItems: "center", justifyContent: "center" },
  itemCard: { minHeight: 84, paddingVertical: spacing.xs, flexDirection: "row", alignItems: "center", gap: spacing.sm },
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
