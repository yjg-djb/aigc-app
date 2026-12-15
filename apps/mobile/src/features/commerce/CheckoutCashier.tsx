import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import { checkoutCopy as copy } from "../../shared/messages/checkout.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { OrderPaymentStatusCard } from "./OrderPaymentStatusCard.tsx";

function formatRemainingCountdown(paymentDueAt: string | null, nowMs: number): string | null {
  if (!paymentDueAt) return null;
  const dueMs = Date.parse(paymentDueAt);
  if (!Number.isFinite(dueMs)) return null;
  const remainingSec = Math.floor((dueMs - nowMs) / 1000);
  if (remainingSec <= 0 || remainingSec >= 24 * 3600) return null;
  const hours = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function CheckoutCashier({ order, onBack, onOpenOrder }: {
  readonly order: CommerceOrder; readonly onBack: () => void; readonly onOpenOrder: (id: string) => void;
}) {
  const openOrder = () => onOpenOrder(order.id);
  const [paidConfirmed, setPaidConfirmed] = useState(order.paymentStatus === "paid");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const shouldTick = order.status === "pending_payment" && Boolean(order.paymentDueAt);
  useEffect(() => {
    if (!shouldTick) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [shouldTick]);

  const countdown = shouldTick ? formatRemainingCountdown(order.paymentDueAt, nowMs) : null;
  const totalQuantity = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const firstName = order.items[0]?.productName ?? "";
  const summaryLine = firstName ? `${firstName}${totalQuantity > 0 ? ` · 共 ${totalQuantity} 件` : ""}` : null;

  return <View style={styles.screen}>
    <DetailHeader title={copy.cashier} backLabel={copy.back} onBack={onBack} />
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.hero}>
        {countdown ? (
          <View style={styles.countdownPill}>
            <Text style={styles.countdownText}>剩余支付时间 {countdown}</Text>
          </View>
        ) : null}
        <Text style={styles.total}>{formatCommerceMoney(order.total, order.currency)}</Text>
        {summaryLine ? <Text numberOfLines={1} style={styles.summary}>{summaryLine}</Text> : null}
      </View>
      <OrderPaymentStatusCard compact order={order} onRefreshOrder={openOrder} onPaidChange={setPaidConfirmed} />
      {!paidConfirmed && order.paymentStatus !== "paid" ? (
        <Pressable accessibilityRole="button" onPress={openOrder} style={({ pressed }) => [styles.details, pressed && styles.pressed]}>
          <Text style={styles.detailsText}>{copy.orderDetails}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 },
  hero: { alignItems: "center", gap: spacing.xs + 2, paddingTop: spacing.lg, paddingBottom: spacing.xl },
  countdownPill: { paddingHorizontal: 14, paddingVertical: 5, borderRadius: radii.pill, backgroundColor: "#FEF3C7" },
  countdownText: { ...typography.caption, fontWeight: "700", color: "#B45309" },
  total: { fontSize: 38, lineHeight: 46, fontWeight: "900", color: colors.ink, letterSpacing: -0.5 },
  summary: { ...typography.small, color: colors.muted, maxWidth: "90%" },
  details: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", marginTop: spacing.md },
  detailsText: { ...typography.small, color: colors.secondaryInk, textDecorationLine: "underline" },
  pressed: { opacity: 0.65 },
});
