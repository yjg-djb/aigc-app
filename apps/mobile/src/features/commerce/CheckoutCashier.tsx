import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import { checkoutCopy as copy } from "../../shared/messages/checkout.ts";
import { colors, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { OrderPaymentStatusCard } from "./OrderPaymentStatusCard.tsx";

export function CheckoutCashier({ order, onBack, onOpenOrder }: {
  readonly order: CommerceOrder; readonly onBack: () => void; readonly onOpenOrder: (id: string) => void;
}) {
  const openOrder = () => onOpenOrder(order.id);
  return <View style={styles.screen}>
    <DetailHeader title={copy.cashier} backLabel={copy.back} onBack={onBack} />
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.amount}><Text style={styles.label}>{copy.orderAmount}</Text><Text style={styles.total}>{formatCommerceMoney(order.total, order.currency)}</Text></View>
      <OrderPaymentStatusCard compact order={order} onRefreshOrder={openOrder} />
      <Pressable accessibilityRole="button" onPress={openOrder} style={styles.details}><Text style={styles.label}>{copy.orderDetails}</Text></Pressable>
    </ScrollView>
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas }, content: { padding: spacing.lg },
  amount: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  label: { ...typography.body, color: colors.secondaryInk }, total: { ...typography.display, color: colors.ink },
  details: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", marginTop: spacing.md },
});
