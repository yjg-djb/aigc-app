import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useState } from "react";
import { useAlipayConsent } from "../../platform/payments/useAlipayConsent.ts";
import { openAlipayPrivacy } from "../../platform/payments/alipayPrivacy.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { paymentReadBinding, presentOrderPayment } from "./paymentStatusPresentation.ts";
import { useOrderPaymentStatus } from "./useOrderPaymentStatus.ts";
import { usePaymentSession } from "../../shared/payments/usePaymentSession.ts";

import { checkoutCopy } from "../../shared/messages/checkout.ts";
const copy = zhCN.paymentStatus;
export function OrderPaymentStatusCard({ order, onRefreshOrder, compact = false }: { readonly order: CommerceOrder; readonly onRefreshOrder: () => void; readonly compact?: boolean }) {
  const session = useMobileSession();
  const { fontScale, width } = useWindowDimensions();
  const stackActions = fontScale >= 1.35 || width < 360;
  const binding = paymentReadBinding(session);
  const paymentSession = usePaymentSession();
  const consent = useAlipayConsent();
  const [privacyFailed, setPrivacyFailed] = useState(false);
  const payment = useOrderPaymentStatus(order.id, binding, paymentSession?.runtime, undefined, paymentSession?.owner);
  const wechat = presentOrderPayment(order, payment.state, { available: payment.wechatpayAvailable, provider: "wechatpay" });
  const alipay = presentOrderPayment(order, payment.state, { available: payment.alipayAvailable, provider: "alipay" });
  const view = payment.state.reference?.provider === "alipay" || (!payment.state.reference && !payment.wechatpayAvailable && payment.alipayAvailable) ? alipay : wechat;
  const readyToPay = wechat.canBegin || alipay.canBegin;
  const routine = view.showPay && !view.failureBody && !view.pauseBody && !payment.state.reference && !payment.state.creationUnconfirmed && (readyToPay || Boolean(alipay.canOfferConsent && consent?.enabled && !consent.accepted));
  const compactPaid = compact && view.tone === "success" && !view.showPay && !view.busy;
  if (!binding) return <View style={styles.card}><Text accessibilityRole="header" style={styles.title}>{copy.accountTitle}</Text><Text style={styles.body}>{copy.signInBody}</Text></View>;
  return (
    <View style={[styles.card, compactPaid && styles.cardCentered]}>
      {!compactPaid ? <Text accessibilityRole="header" style={styles.label}>{compact ? checkoutCopy.paymentMethod : copy.sectionTitle}</Text> : null}
      {compactPaid ? (
        <View accessibilityLiveRegion="polite" style={styles.paidHero}>
          <View accessible={false} style={styles.paidCheckCircle}><Text style={styles.paidCheckMark}>✓</Text></View>
          <Text style={[styles.title, styles.success, styles.paidTitle]}>{view.title}</Text>
          <Text style={styles.paidSubtitle}>{copy.paidBody}</Text>
        </View>
      ) : !compact || !routine || view.busy ? <View accessibilityLiveRegion="polite" accessibilityState={{ busy: view.busy }} style={styles.status}>
        {!compact && view.previousResult ? <Text style={styles.meta}>{view.previousResult}</Text> : null}
        <Text style={[styles.title, view.tone === "success" && styles.success, view.tone === "attention" && styles.attention]}>{view.title}</Text>
        {!compact || !routine ? <Text style={styles.body}>{view.body}</Text> : null}
        {view.activity ? <Text style={styles.meta}>{view.activity}</Text> : null}
        {view.failureBody ? <Text style={styles.failure}>{view.failureBody}</Text> : null}
        {view.pauseBody ? <Text style={styles.meta}>{view.pauseBody}</Text> : null}
      </View> : null}
      {view.showPay && consent?.enabled ? <View style={styles.consent}>
        <View style={styles.consentInline}>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={copy.alipayConsent} accessibilityState={{ checked: consent.accepted, disabled: view.busy }}
            disabled={view.busy} onPress={() => { consent.setAccepted(!consent.accepted); payment.read(); }} style={styles.consentCheckboxHit}>
            <View accessible={false} style={[styles.checkbox, consent.accepted && styles.checkboxSelected]}><Text style={styles.checkboxMark}>{consent.accepted ? "✓" : ""}</Text></View>
            <Text style={styles.consentText}>已阅读并同意</Text>
          </Pressable>
          <Pressable accessibilityRole="link" accessibilityLabel={copy.alipayPrivacy} onPress={() => { setPrivacyFailed(false); void openAlipayPrivacy().catch(() => setPrivacyFailed(true)); }} style={styles.privacyLink}>
            <Text style={styles.privacyLinkText}>《支付宝支付隐私说明》</Text>
          </Pressable>
        </View>
        {privacyFailed ? <Text accessibilityRole="alert" style={styles.failure}>{copy.alipayPrivacyError}</Text> : null}
      </View> : null}
      <View style={[styles.actions, compactPaid && styles.paidActions]}>
        {view.showPay ? <>
          {!compact || payment.wechatpayAvailable ? <Action primary stacked={compact || stackActions} disabled={!wechat.canBegin} label={payment.wechatpayAvailable ? copy.payWechat : `${copy.payWechat} · ${copy.channelUnavailable}`} onPress={() => payment.begin("wechatpay")} /> : null}
          {!compact || payment.alipayAvailable || consent?.enabled ? <Action primary={compact} stacked={compact || stackActions} disabled={!alipay.canBegin || Boolean(consent?.enabled && !consent.accepted)} label={payment.alipayAvailable || consent?.enabled ? copy.payAlipay : `${copy.payAlipay} · ${copy.channelUnavailable}`} onPress={() => payment.begin("alipay")} /> : null}
        </> : null}
        {view.showPay && alipay.canContinuePending ? (
          <Action primary stacked={compact || stackActions} disabled={Boolean(consent?.enabled && !consent.accepted)} label={copy.continueAlipay} onPress={payment.continuePending} />
        ) : null}
        {view.canRetry ? <Action stacked={compact || stackActions} label={copy.retryOriginal} onPress={payment.retry} /> : null}
        {!compactPaid && view.canRead && (!compact || (!routine && !view.canObserve)) ? <Action stacked={compact || stackActions} label={copy.read} onPress={payment.read} /> : null}
        {!compactPaid && view.canObserve ? <Action stacked={compact || stackActions} label={copy.observe} onPress={payment.observe} /> : null}
        {view.canPause ? <Action stacked={compact || stackActions} label={copy.pause} onPress={payment.pause} /> : null}
        {compactPaid ? <Action primary stacked label={checkoutCopy.orderDetails} onPress={onRefreshOrder} />
          : view.canRefreshOrder ? <Action stacked={compact || stackActions} label={copy.refreshOrder} onPress={onRefreshOrder} /> : null}
      </View>
      {!compactPaid && view.orderChanged ? <Text style={styles.meta}>{copy.orderChangedBody}</Text> : null}
      {view.showPay && !compact && view.launchBody !== view.failureBody ? <Text style={styles.boundary}>{consent?.enabled && !consent.accepted ? copy.alipayConsentRequired : view.launchBody}</Text> : null}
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
  consent: { marginTop: spacing.sm },
  consentInline: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 2 },
  consentCheckboxHit: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingVertical: spacing.xs },
  privacyLink: { minHeight: touchTargets.minimum, justifyContent: "center", paddingVertical: spacing.xs },
  privacyLinkText: { ...typography.small, color: colors.ink, fontWeight: "600", textDecorationLine: "underline" },
  consentText: { ...typography.small, color: colors.secondaryInk },
  checkbox: { width: 18, height: 18, borderWidth: 1.25, borderColor: colors.strongLine, borderRadius: 5, alignItems: "center", justifyContent: "center" },
  checkboxSelected: { backgroundColor: colors.ink, borderColor: colors.ink }, checkboxMark: { color: colors.inverse, fontSize: 11, fontWeight: "800" },
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.md, marginTop: spacing.sm },
  cardCentered: { alignItems: "center", paddingVertical: spacing.lg },
  paidHero: { alignItems: "center", gap: spacing.xs, width: "100%" },
  paidCheckCircle: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#ECFDF5", alignItems: "center", justifyContent: "center", marginBottom: spacing.xxs },
  paidCheckMark: { color: colors.success, fontSize: 22, fontWeight: "800" },
  paidTitle: { textAlign: "center" },
  paidSubtitle: { ...typography.small, color: colors.muted, textAlign: "center" },
  paidActions: { width: "100%", marginTop: spacing.md },
  label: { ...typography.label, color: colors.muted },
  status: { marginTop: spacing.sm },
  title: { ...typography.heading, color: colors.ink },
  success: { color: colors.success }, attention: { color: colors.warning },
  body: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  meta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  failure: { ...typography.body, color: colors.warning, marginTop: spacing.sm },
  boundary: { ...typography.small, color: colors.muted, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, marginTop: spacing.md, paddingTop: spacing.sm },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  action: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, minHeight: 46, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.strongLine, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, alignItems: "center", justifyContent: "center" },
  stackedAction: { flexBasis: "100%" },
  primaryAction: { backgroundColor: colors.ink, borderColor: colors.ink }, primaryText: { color: colors.inverse },
  disabledAction: { backgroundColor: colors.softFill, borderColor: colors.line }, disabledText: { color: colors.muted },
  actionText: { ...typography.label, color: colors.ink, textAlign: "center" }, pressed: { opacity: 0.65 },
});
