import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { paymentReadBinding, presentOrderPayment } from "./paymentStatusPresentation.ts";
import { useOrderPaymentStatus } from "./useOrderPaymentStatus.ts";
import { usePaymentSession } from "../../shared/payments/usePaymentSession.ts";

const copy = zhCN.paymentStatus;
export function OrderPaymentStatusCard({ order, onRefreshOrder }: { readonly order: CommerceOrder; readonly onRefreshOrder: () => void }) {
  const session = useMobileSession();
  const { fontScale, width } = useWindowDimensions();
  const stackActions = fontScale >= 1.35 || width < 360;
  const binding = paymentReadBinding(session);
  const paymentSession = usePaymentSession();
  const payment = useOrderPaymentStatus(order.id, binding, paymentSession?.runtime, undefined, paymentSession?.owner);
  const wechat = presentOrderPayment(order, payment.state, { available: payment.wechatpayAvailable, provider: "wechatpay" });
  const alipay = presentOrderPayment(order, payment.state, { available: payment.alipayAvailable, provider: "alipay" });
  const view = payment.state.reference?.provider === "alipay" || (!payment.state.reference && !payment.wechatpayAvailable && payment.alipayAvailable) ? alipay : wechat;
  if (!binding) return <View style={styles.card}><Text accessibilityRole="header" style={styles.title}>{copy.accountTitle}</Text><Text style={styles.body}>{copy.signInBody}</Text></View>;
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.label}>{copy.sectionTitle}</Text>
      <View accessibilityLiveRegion="polite" accessibilityState={{ busy: view.busy }} style={styles.status}>
        {view.previousResult ? <Text style={styles.meta}>{view.previousResult}</Text> : null}
        <Text style={[styles.title, view.tone === "success" && styles.success, view.tone === "attention" && styles.attention]}>{view.title}</Text>
        <Text style={styles.body}>{view.body}</Text>
        {view.activity ? <Text style={styles.meta}>{view.activity}</Text> : null}
        {view.failureBody ? <Text style={styles.failure}>{view.failureBody}</Text> : null}
        {view.pauseBody ? <Text style={styles.meta}>{view.pauseBody}</Text> : null}
      </View>
      <View style={styles.actions}>
        {view.showPay ? <>
          <Action primary stacked={stackActions} disabled={!wechat.canBegin} label={payment.wechatpayAvailable ? copy.payWechat : `${copy.payWechat} · ${copy.channelUnavailable}`} onPress={() => payment.begin("wechatpay")} />
          <Action stacked={stackActions} disabled={!alipay.canBegin} label={payment.alipayAvailable ? copy.payAlipay : `${copy.payAlipay} · ${copy.channelUnavailable}`} onPress={() => payment.begin("alipay")} />
        </> : null}
        {view.canRetry ? <Action stacked={stackActions} label={copy.retryOriginal} onPress={payment.retry} /> : null}
        {view.canRead ? <Action stacked={stackActions} label={copy.read} onPress={payment.read} /> : null}
        {view.canObserve ? <Action stacked={stackActions} label={copy.observe} onPress={payment.observe} /> : null}
        {view.canPause ? <Action stacked={stackActions} label={copy.pause} onPress={payment.pause} /> : null}
        {view.canRefreshOrder ? <Action stacked={stackActions} label={copy.refreshOrder} onPress={onRefreshOrder} /> : null}
      </View>
      {view.orderChanged ? <Text style={styles.meta}>{copy.orderChangedBody}</Text> : null}
      {view.showPay && view.launchBody !== view.failureBody ? <Text style={styles.boundary}>{view.launchBody}</Text> : null}
    </View>
  );
}

function Action({ label, onPress, stacked, disabled = false, primary = false }: { readonly label: string; readonly onPress: () => void; readonly stacked: boolean; readonly disabled?: boolean; readonly primary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={disabled ? undefined : onPress}
    style={({ pressed }) => [styles.action, primary && !disabled && styles.primaryAction, disabled && styles.disabledAction, stacked && styles.stackedAction, pressed && !disabled && styles.pressed]}>
    <Text style={[styles.actionText, primary && !disabled && styles.primaryText, disabled && styles.disabledText]}>{label}</Text>
  </Pressable>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.md, marginTop: spacing.sm },
  label: { ...typography.label, color: colors.muted },
  status: { marginTop: spacing.sm },
  title: { ...typography.heading, color: colors.ink },
  success: { color: colors.success }, attention: { color: colors.warning },
  body: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  meta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  failure: { ...typography.body, color: colors.warning, marginTop: spacing.sm },
  boundary: { ...typography.small, color: colors.muted, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, marginTop: spacing.md, paddingTop: spacing.sm },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  action: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, minHeight: touchTargets.minimum, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.strongLine, borderRadius: radii.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, alignItems: "center", justifyContent: "center" },
  stackedAction: { flexBasis: "100%" },
  primaryAction: { backgroundColor: colors.ink }, primaryText: { color: colors.inverse },
  disabledAction: { backgroundColor: colors.softFill }, disabledText: { color: colors.muted },
  actionText: { ...typography.label, color: colors.ink, textAlign: "center" }, pressed: { opacity: 0.65 },
});
