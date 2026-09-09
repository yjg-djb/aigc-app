import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { zhCN } from "../../shared/messages/zh-CN";
import { brandGradients, colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";

const copy = zhCN.signIn;

export function SignInPanel({ onBack, pendingDestination, autoStart = false }: { onBack: () => void; pendingDestination?: string; autoStart?: boolean }) {
  const session = useMobileSession();
  const contentWidth = Math.min(useWindowDimensions().width, 520) - spacing.lg * 2;
  const [detailsVisible, setDetailsVisible] = useState(false);
  const automaticAttempted = useRef(false);
  const verifying = session.status === "unverified";
  const error = session.accountRead.status === "error" || session.accountRead.status === "offline"
    || (session.accountRead.status === "authentication-required" && (verifying || session.accountRead.code !== "AUTHENTICATION_REQUIRED"));
  const busy = session.busy || session.status === "booting";

  // Protected navigation can open the real browser form directly. Cancellation
  // or failure leaves this page available for an explicit retry, without loops.
  useEffect(() => {
    if (!autoStart || automaticAttempted.current || busy || error) return;
    if (session.status !== "signed-out" && session.status !== "unverified") return;
    automaticAttempted.current = true;
    void (verifying ? session.verify() : session.signIn());
  }, [autoStart, busy, error, session.status, session.signIn, session.verify, verifying]);

  return <View style={styles.screen}>
    <Pressable accessibilityLabel={copy.returning} accessibilityRole="button" onPress={onBack} style={styles.back}><AppIcon name="back" size={18} color={colors.ink} /></Pressable>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.introduction}>
        <View accessible accessibilityRole="image" accessibilityLabel={zhCN.brand.name} style={styles.logoCrop}>
          <Image accessible={false} source={require("../../../assets/login-design-reference.png")} style={[styles.logoSource, { left: (contentWidth - 470.5) / 2 }]} />
        </View>
        <Text accessibilityRole="header" style={styles.brand}>{copy.tagline}</Text>
        <Text style={styles.subtitle}>{copy.subtitle}</Text>
      </View>
      <View style={styles.actions}>
        <View accessibilityRole="tablist" style={styles.tabs}>
          <View accessibilityRole="tab" accessibilityState={{ disabled: true }} style={styles.tab}><Text style={styles.unavailableTab}>{copy.codeTab}</Text><Text style={styles.caption}>{copy.unavailable}</Text></View>
          <View accessibilityRole="tab" accessibilityState={{ selected: true }} style={styles.tab}><Text style={styles.tabTitle}>{copy.passwordTab}</Text><View style={styles.tabUnderline} /></View>
        </View>
        <Text style={styles.accountTitle}>{copy.companyAccount}</Text>
        {pendingDestination ? <Text style={styles.pending}><Text style={styles.caption}>{copy.pending}</Text>{pendingDestination}</Text> : null}
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
          onPress={() => void (verifying ? session.verify() : session.signIn())}
          style={({ pressed }) => [styles.primary, (busy || pressed) && styles.dimmed]}>
          {busy ? <ActivityIndicator accessible={false} color={colors.inverse} /> : null}
          <Text style={styles.primaryText}>{busy ? (session.operation === "sign-in" ? copy.busy : copy.checking) : verifying ? copy.verify : copy.action}</Text>
        </Pressable>
        <Text style={styles.browserHint}>{copy.browserHint}</Text>
        {verifying ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void session.signIn()} style={styles.secondary}><Text style={styles.secondaryText}>{copy.changeAccount}</Text></Pressable> : null}
        <Pressable accessibilityRole="button" onPress={onBack} style={styles.secondary}><Text style={styles.secondaryText}>{copy.returning}</Text></Pressable>
      </View>
      {error ? <View accessibilityLiveRegion="polite" style={styles.error}>
        <Text accessibilityRole="header" style={styles.errorTitle}>{copy.error}</Text>
        <Text style={styles.body}>{copy.retryHint}</Text>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: detailsVisible }} onPress={() => setDetailsVisible(value => !value)} style={styles.secondary}>
          <Text style={styles.secondaryText}>{detailsVisible ? copy.hideDetails : copy.details}</Text>
        </Pressable>
        {detailsVisible ? <Text selectable style={styles.caption}>{session.message}</Text> : null}
      </View> : null}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.loginCanvas, experimental_backgroundImage: brandGradients.background },
  content: { flexGrow: 1, width: "100%", maxWidth: 520, alignSelf: "center", padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.xl },
  back: { width: 48, height: 48, marginLeft: spacing.sm, alignItems: "center", justifyContent: "center" },
  introduction: { gap: spacing.sm, alignItems: "center" },
  logoCrop: { width: "100%", height: 144, overflow: "hidden" },
  logoSource: { position: "absolute", width: 470.5, height: 836, top: -74 },
  brand: { ...typography.display, color: colors.ink, textAlign: "center" },
  subtitle: { ...typography.body, color: colors.muted, textAlign: "center" },
  body: { ...typography.body, color: colors.muted },
  caption: { ...typography.small, color: colors.muted },
  pending: { ...typography.body, color: colors.ink, textAlign: "center" },
  actions: { gap: spacing.md, backgroundColor: colors.surface, borderRadius: radii.xxl, padding: spacing.lg },
  tabs: { flexDirection: "row", alignItems: "flex-start", marginBottom: spacing.md },
  tab: { flex: 1, minHeight: 56, alignItems: "center", gap: spacing.xxs },
  tabTitle: { ...typography.heading, color: colors.ink },
  unavailableTab: { ...typography.heading, color: colors.muted },
  tabUnderline: { height: 3, width: 48, borderRadius: radii.pill, backgroundColor: colors.brandBlue, experimental_backgroundImage: brandGradients.primary, marginTop: spacing.xs },
  accountTitle: { ...typography.body, color: colors.muted, textAlign: "center" },
  browserHint: { ...typography.small, color: colors.muted, textAlign: "center" },
  primary: { minHeight: 52, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.brandBlue, experimental_backgroundImage: brandGradients.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  primaryText: { ...typography.heading, color: colors.inverse },
  dimmed: { opacity: 0.6 },
  secondary: { minHeight: 48, paddingVertical: spacing.sm, justifyContent: "center", alignItems: "center" },
  secondaryText: { ...typography.label, color: colors.ink },
  error: { padding: spacing.md, backgroundColor: colors.surface, borderRadius: radii.md, gap: spacing.xs },
  errorTitle: { ...typography.heading, color: colors.ink },
});
