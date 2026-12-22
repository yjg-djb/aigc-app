import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useEffect, useRef, useState } from "react";
import { useAlipayConsent } from "../../platform/payments/useAlipayConsent.ts";
import { openAlipayPrivacy } from "../../platform/payments/alipayPrivacy.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { paymentReadBinding, presentOrderPayment } from "./paymentStatusPresentation.ts";
import { useOrderPaymentStatus } from "./useOrderPaymentStatus.ts";
import { usePaymentSession } from "../../shared/payments/usePaymentSession.ts";

import { checkoutCopy } from "../../shared/messages/checkout.ts";
const copy = zhCN.paymentStatus;
export function OrderPaymentStatusCard({ order, onRefreshOrder, compact = false, onPaidChange }: { readonly order: CommerceOrder; readonly onRefreshOrder: () => void; readonly compact?: boolean; readonly onPaidChange?: (paid: boolean) => void }) {
  const session = useMobileSession();
  const { fontScale, width } = useWindowDimensions();
  const stackActions = fontScale >= 1.35 || width < 360;
  const binding = paymentReadBinding(session);
  const paymentSession = usePaymentSession();
  const consent = useAlipayConsent();
  const [privacyFailed, setPrivacyFailed] = useState(false);
  const payment = useOrderPaymentStatus(order.id, binding, paymentSession?.runtime, undefined, paymentSession?.owner);
  const returnedToOrder = useRef<string | null>(null);
  const { authority, lastReturn, reference, phase } = payment.state;
  useEffect(() => {
    if (!compact || !binding || phase !== "confirming" || lastReturn !== "cancelled" || reference?.provider !== "alipay") return;
    const latest = authority?.order;
    if (!latest || latest.id !== order.id || latest.paymentAnomaly !== null
      || latest.status !== "pending_payment" || latest.paymentStatus !== "unpaid") return;
    const key = binding + ":" + order.id + ":" + reference.idempotencyKey;
    if (returnedToOrder.current === key) return;
    returnedToOrder.current = key;
    onRefreshOrder();
  }, [authority, binding, compact, lastReturn, onRefreshOrder, order.id, phase, reference]);
  const syncAvailability = payment.syncAvailability;
  const consentAccepted = consent?.accepted ?? false;
  useEffect(() => { syncAvailability(); }, [consentAccepted, syncAvailability]);
  const wechat = presentOrderPayment(order, payment.state, { available: payment.wechatpayAvailable, provider: "wechatpay" });
  const alipay = presentOrderPayment(order, payment.state, { available: payment.alipayAvailable, provider: "alipay" });
  const view = payment.state.reference?.provider === "alipay" || (!payment.state.reference && !payment.wechatpayAvailable && payment.alipayAvailable) ? alipay : wechat;
  const readyToPay = wechat.canBegin || alipay.canBegin;
  const routine = view.showPay && !view.failureBody && !view.pauseBody && !payment.state.reference && !payment.state.creationUnconfirmed && (readyToPay || Boolean(alipay.canOfferConsent && consent?.enabled && !consent.accepted));
  const compactPaid = compact && view.tone === "success" && !view.showPay && !view.busy;
  useEffect(() => { onPaidChange?.(compactPaid); }, [compactPaid, onPaidChange]);
  const rememberedConsent = Boolean(consent?.enabled && consent.remembered && consent.accepted);
  const alipayDisabled = !alipay.canBegin || Boolean(consent?.enabled && !consent.accepted);
  const formattedTotal = formatCommerceMoney(order.total, order.currency);

  const compactReadFailure = Boolean(view.failureBody && !payment.state.creationUnconfirmed && payment.state.failure?.recovery !== "sign-in" && payment.state.phase !== "unavailable");
  const showContinueAlipay = Boolean(view.showPay && alipay.canContinuePending);
  const compactPendingStatus = Boolean(
    !compactReadFailure && !view.failureBody && !view.pauseBody
    && view.tone === "neutral" && payment.state.authority
    && (view.canObserve || (view.busy && view.title === copy.pendingTitle)),
  );
  const showCompactStatus = !routine && (
    view.busy
    || compactPendingStatus
    || Boolean(view.failureBody)
    || Boolean(view.pauseBody)
    || Boolean(payment.state.authority)
    || view.tone === "attention"
  );

  if (!binding) return <View style={styles.card}><Text accessibilityRole="header" style={styles.title}>{copy.accountTitle}</Text><Text style={styles.body}>{copy.signInBody}</Text></View>;

  if (compact) {
    return (
      <View style={styles.compactWrap}>
        {compactPaid ? (
          <View style={[styles.card, styles.cardCentered]}>
            <View accessibilityLiveRegion="polite" style={styles.paidHero}>
              <View accessible={false} style={styles.paidCheckCircle}><Text style={styles.paidCheckMark}>✓</Text></View>
              <Text style={[styles.title, styles.success, styles.paidTitle]}>{view.title}</Text>
              <Text style={styles.paidSubtitle}>{copy.paidBody}</Text>
            </View>
            <View style={[styles.compactButtons, styles.paidActions]}>
              <Action primary fullWidth label={checkoutCopy.orderDetails} onPress={onRefreshOrder} />
            </View>
          </View>
        ) : (
          <>
            <View style={styles.methodCard}>
              <Text accessibilityRole="header" style={styles.methodCardTitle}>{checkoutCopy.paymentMethod}</Text>
              {view.showPay && (payment.alipayAvailable || consent?.enabled) ? (
                <View style={styles.methodRow}>
                  <View style={styles.alipayLogo}><Text style={styles.alipayLogoText}>支</Text></View>
                  <Text style={styles.methodName}>{copy.payAlipay}</Text>
                  <View style={styles.methodSelected}><Text style={styles.methodSelectedMark}>✓</Text></View>
                </View>
              ) : null}
              {showCompactStatus ? (
                <View accessibilityLiveRegion="polite" accessibilityState={{ busy: view.busy }} style={styles.compactStatus}>
                  {compactReadFailure && !view.busy ? (
                    <View style={styles.compactFailureRow}>
                      <Text style={styles.compactFailureText}>支付状态获取失败</Text>
                      {view.canRead ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={copy.read}
                          onPress={payment.read}
                          style={({ pressed }) => [styles.compactRetryPill, pressed && styles.pressed]}
                        >
                          <Text style={styles.compactRetryText}>重试</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : compactPendingStatus ? (
                    <View style={styles.compactPendingRow}>
                      <View style={styles.compactPendingLeft}>
                        <View accessible={false} style={styles.compactPendingDot} />
                        <Text style={styles.compactPendingText}>{view.title}</Text>
                      </View>
                      {view.busy ? (
                        <Text style={styles.compactMeta}>{view.activity ?? "核对中…"}</Text>
                      ) : view.canObserve ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={copy.observe}
                          onPress={payment.observe}
                          style={({ pressed }) => [styles.compactRetryPill, pressed && styles.pressed]}
                        >
                          <Text style={styles.compactRetryText}>刷新状态</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : (
                    <>
                      {view.tone === "attention" || (!view.showPay && payment.state.authority) ? (
                        <>
                          <Text style={[styles.compactStatusTitle, view.tone === "attention" && styles.attention]}>{view.title}</Text>
                          {view.tone === "attention" ? <Text style={styles.compactStatusBody}>{view.body}</Text> : null}
                        </>
                      ) : null}
                      {view.activity ? <Text style={styles.compactMeta}>{view.activity}</Text> : null}
                      {view.failureBody ? <Text style={styles.compactFailureText}>{view.failureBody}</Text> : null}
                      {view.pauseBody ? <Text style={styles.compactMeta}>{view.pauseBody}</Text> : null}
                    </>
                  )}
                </View>
              ) : null}
            </View>

            <View style={styles.compactActionArea}>
              {view.showPay && consent?.enabled ? (
                <View style={styles.compactConsent}>
                  {rememberedConsent ? (
                    <View style={styles.rememberedRow}>
                      <Text style={styles.rememberedText}>已同意</Text>
                      <Pressable accessibilityRole="link" accessibilityLabel={copy.alipayPrivacy} onPress={() => { setPrivacyFailed(false); void openAlipayPrivacy().catch(() => setPrivacyFailed(true)); }} style={styles.rememberedLinkHit}>
                        <Text style={styles.rememberedLinkText}>《支付宝支付隐私说明》</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <View style={styles.consentInlineCentered}>
                      <Pressable accessibilityRole="checkbox" accessibilityLabel={copy.alipayConsent} accessibilityState={{ checked: consent.accepted, disabled: view.busy }}
                        disabled={view.busy} onPress={() => { consent.setAccepted(!consent.accepted); syncAvailability(); }} style={styles.consentCheckboxHit}>
                        <View accessible={false} style={[styles.checkbox, consent.accepted && styles.checkboxSelected]}><Text style={styles.checkboxMark}>{consent.accepted ? "✓" : ""}</Text></View>
                        <Text style={styles.consentText}>已阅读并同意</Text>
                      </Pressable>
                      <Pressable accessibilityRole="link" accessibilityLabel={copy.alipayPrivacy} onPress={() => { setPrivacyFailed(false); void openAlipayPrivacy().catch(() => setPrivacyFailed(true)); }} style={styles.privacyLink}>
                        <Text style={styles.privacyLinkText}>《支付宝支付隐私说明》</Text>
                      </Pressable>
                    </View>
                  )}
                  {privacyFailed ? <Text accessibilityRole="alert" style={[styles.failure, styles.centeredText]}>{copy.alipayPrivacyError}</Text> : null}
                </View>
              ) : null}

              <View style={styles.compactButtons}>
                {view.showPay && payment.wechatpayAvailable ? (
                  <Action primary fullWidth disabled={!wechat.canBegin} label={copy.payWechat} onPress={() => payment.begin("wechatpay")} />
                ) : null}
                {showContinueAlipay ? (
                  <Action
                    primary
                    fullWidth
                    disabled={Boolean(consent?.enabled && !consent.accepted)}
                    accessibilityLabel={copy.continueAlipay}
                    label={`继续支付 ${formattedTotal}`}
                    onPress={payment.continuePending}
                  />
                ) : view.showPay && (payment.alipayAvailable || consent?.enabled) ? (
                  <Action
                    primary
                    fullWidth
                    disabled={alipayDisabled}
                    accessibilityLabel={copy.payAlipay}
                    label={`确认支付 ${formattedTotal}`}
                    onPress={() => payment.begin("alipay")}
                  />
                ) : null}
                {view.canRetry ? <Action fullWidth label={copy.retryOriginal} onPress={payment.retry} /> : null}
                {view.canRead && !routine && !view.canObserve && !compactReadFailure ? <Action fullWidth label={copy.read} onPress={payment.read} /> : null}
                {view.canObserve && !compactPendingStatus ? <Action fullWidth label={copy.observe} onPress={payment.observe} /> : null}
                {view.canPause ? <Action fullWidth label={copy.pause} onPress={payment.pause} /> : null}
                {view.canRefreshOrder ? <Action fullWidth label={copy.refreshOrder} onPress={onRefreshOrder} /> : null}
              </View>
              {view.orderChanged ? <Text style={[styles.meta, styles.centeredText]}>{copy.orderChangedBody}</Text> : null}
            </View>
          </>
        )}
      </View>
    );
  }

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
      {view.showPay && consent?.enabled ? <View style={styles.consent}>
        {rememberedConsent ? (
          <View style={styles.consentInline}>
            <Text style={styles.consentText}>已同意</Text>
            <Pressable accessibilityRole="link" accessibilityLabel={copy.alipayPrivacy} onPress={() => { setPrivacyFailed(false); void openAlipayPrivacy().catch(() => setPrivacyFailed(true)); }} style={styles.privacyLink}>
              <Text style={styles.privacyLinkText}>《支付宝支付隐私说明》</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.consentInline}>
            <Pressable accessibilityRole="checkbox" accessibilityLabel={copy.alipayConsent} accessibilityState={{ checked: consent.accepted, disabled: view.busy }}
              disabled={view.busy} onPress={() => { consent.setAccepted(!consent.accepted); syncAvailability(); }} style={styles.consentCheckboxHit}>
              <View accessible={false} style={[styles.checkbox, consent.accepted && styles.checkboxSelected]}><Text style={styles.checkboxMark}>{consent.accepted ? "✓" : ""}</Text></View>
              <Text style={styles.consentText}>已阅读并同意</Text>
            </Pressable>
            <Pressable accessibilityRole="link" accessibilityLabel={copy.alipayPrivacy} onPress={() => { setPrivacyFailed(false); void openAlipayPrivacy().catch(() => setPrivacyFailed(true)); }} style={styles.privacyLink}>
              <Text style={styles.privacyLinkText}>《支付宝支付隐私说明》</Text>
            </Pressable>
          </View>
        )}
        {privacyFailed ? <Text accessibilityRole="alert" style={styles.failure}>{copy.alipayPrivacyError}</Text> : null}
      </View> : null}
      <View style={styles.actions}>
        {view.showPay ? <>
          <Action primary stacked={stackActions} disabled={!wechat.canBegin} label={payment.wechatpayAvailable ? copy.payWechat : `${copy.payWechat} · ${copy.channelUnavailable}`} onPress={() => payment.begin("wechatpay")} />
          <Action primary={false} stacked={stackActions} disabled={alipayDisabled} label={payment.alipayAvailable || consent?.enabled ? copy.payAlipay : `${copy.payAlipay} · ${copy.channelUnavailable}`} onPress={() => payment.begin("alipay")} />
        </> : null}
        {view.showPay && alipay.canContinuePending ? (
          <Action primary stacked={stackActions} disabled={Boolean(consent?.enabled && !consent.accepted)} label={copy.continueAlipay} onPress={payment.continuePending} />
        ) : null}
        {view.canRetry ? <Action stacked={stackActions} label={copy.retryOriginal} onPress={payment.retry} /> : null}
        {view.canRead ? <Action stacked={stackActions} label={copy.read} onPress={payment.read} /> : null}
        {view.canObserve ? <Action stacked={stackActions} label={copy.observe} onPress={payment.observe} /> : null}
        {view.canPause ? <Action stacked={stackActions} label={copy.pause} onPress={payment.pause} /> : null}
        {view.canRefreshOrder ? <Action stacked={stackActions} label={copy.refreshOrder} onPress={onRefreshOrder} /> : null}
      </View>
      {view.orderChanged ? <Text style={styles.meta}>{copy.orderChangedBody}</Text> : null}
      {view.showPay && view.launchBody !== view.failureBody ? <Text style={styles.boundary}>{consent?.enabled && !consent.accepted ? copy.alipayConsentRequired : view.launchBody}</Text> : null}
    </View>
  );
}

function Action({ label, accessibilityLabel, onPress, stacked = false, fullWidth = false, disabled = false, primary = false }: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
  readonly stacked?: boolean;
  readonly fullWidth?: boolean;
  readonly disabled?: boolean;
  readonly primary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled }} disabled={disabled} onPress={disabled ? undefined : onPress}
    style={({ pressed }) => [styles.action, fullWidth && styles.fullWidthAction, !fullWidth && stacked && styles.stackedAction, primary && !disabled && styles.primaryAction, disabled && styles.disabledAction, pressed && !disabled && styles.pressed]}>
    <Text style={[styles.actionText, primary && !disabled && styles.primaryText, disabled && styles.disabledText]}>{label}</Text>
  </Pressable>;
}
const styles = StyleSheet.create({
  compactWrap: { gap: spacing.md },
  methodCard: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: spacing.sm },
  methodCardTitle: { ...typography.small, color: colors.muted, fontWeight: "600" },
  methodRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm + 2, paddingVertical: spacing.xs },
  alipayLogo: { width: 38, height: 38, borderRadius: 10, backgroundColor: "#1677FF", alignItems: "center", justifyContent: "center" },
  alipayLogoText: { color: "#FFFFFF", fontSize: 18, fontWeight: "800" },
  methodName: { ...typography.body, fontSize: 15, fontWeight: "700", color: colors.ink, flex: 1 },
  methodSelected: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  methodSelectedMark: { color: colors.inverse, fontSize: 12, fontWeight: "800" },
  compactStatus: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.sm, gap: 4 },
  compactStatusTitle: { ...typography.label, color: colors.ink },
  compactStatusBody: { ...typography.small, color: colors.secondaryInk },
  compactMeta: { ...typography.small, color: colors.muted },
  compactFailureRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  compactPendingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  compactPendingLeft: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  compactPendingDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.warning },
  compactPendingText: { ...typography.small, color: colors.warning, fontWeight: "600" },
  compactFailureText: { ...typography.small, color: colors.warning, flex: 1 },
  compactRetryPill: { minHeight: 32, paddingHorizontal: 14, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  compactRetryText: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  compactActionArea: { gap: spacing.sm },
  compactConsent: { gap: spacing.xxs },
  rememberedRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", flexWrap: "wrap", columnGap: 2 },
  rememberedText: { ...typography.small, color: colors.muted },
  rememberedLinkHit: { minHeight: 36, justifyContent: "center" },
  rememberedLinkText: { ...typography.small, color: colors.secondaryInk, fontWeight: "600", textDecorationLine: "underline" },
  consentInlineCentered: { flexDirection: "row", alignItems: "center", justifyContent: "center", flexWrap: "wrap", columnGap: 2 },
  compactButtons: { gap: spacing.sm, width: "100%" },
  centeredText: { textAlign: "center" },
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
  action: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, minHeight: 50, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.strongLine, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, alignItems: "center", justifyContent: "center" },
  fullWidthAction: { flexGrow: 0, flexShrink: 0, flexBasis: "auto", width: "100%", height: 50 },
  stackedAction: { flexBasis: "100%" },
  primaryAction: { backgroundColor: colors.ink, borderColor: colors.ink }, primaryText: { color: colors.inverse, fontWeight: "800" },
  disabledAction: { backgroundColor: colors.softFill, borderColor: colors.line }, disabledText: { color: colors.muted },
  actionText: { ...typography.label, color: colors.ink, textAlign: "center" }, pressed: { opacity: 0.65 },
});
