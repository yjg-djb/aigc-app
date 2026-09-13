import { useState } from "react";
import { PhoneRegistrationForm } from "./PhoneRegistrationForm.tsx";
import { mobilePhoneRegistration } from "../../platform/auth/phoneRegistration.ts";
import { phoneRegistrationCopy as registrationCopy } from "../../shared/messages/phoneRegistration.ts";
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { zhCN } from "../../shared/messages/zh-CN";
import { brandGradients, colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { PhoneSignInForm } from "./PhoneSignInForm.tsx";
import type { PhoneSignInAdapter } from "../../platform/auth/phoneSignInContract.ts";
import { phoneSignInCopy } from "../../shared/messages/phoneSignIn.ts";

const copy = zhCN.signIn;
// The next-install surface is available; the identity capability is still
// awaiting candidate deployment and device acceptance. No password is sent.
const pendingPhoneAdapter: PhoneSignInAdapter = {
  passwordAvailable: false, smsAvailable: false,
  async requestSms() { throw new Error(phoneSignInCopy.smsUnavailable); },
  async submit() { throw new Error(phoneSignInCopy.passwordUnavailable); },
};

export function SignInPanel({ onBack, pendingDestination }: { onBack: () => void; pendingDestination?: string }) {
  const session = useMobileSession();
  const contentWidth = Math.min(useWindowDimensions().width, 520) - spacing.lg * 2;
  const [detailsVisible, setDetailsVisible] = useState(false);
  const [changeAccount, setChangeAccount] = useState(false);
  const [register, setRegister] = useState(false);
  const verifying = session.status === "unverified";
  const error = session.accountRead.status === "error" || session.accountRead.status === "offline"
    || (session.accountRead.status === "authentication-required" && (verifying || session.accountRead.code !== "AUTHENTICATION_REQUIRED"));
  const busy = session.busy || session.status === "booting";

  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.screen}>
    <Pressable accessibilityLabel={copy.returning} accessibilityRole="button" onPress={onBack} style={styles.back}><AppIcon name="back" size={18} color={colors.ink} /></Pressable>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <View style={styles.introduction}>
        <View accessible accessibilityRole="image" accessibilityLabel={zhCN.brand.name} style={styles.logoCrop}>
          <Image accessible={false} source={require("../../../assets/login-design-reference.png")} style={[styles.logoSource, { left: (contentWidth - 470.5) / 2 }]} />
          <View pointerEvents="none" style={styles.logoFeather} />
        </View>
        <Text accessibilityRole="header" style={styles.brand}>{copy.tagline}</Text>
        <Text style={styles.subtitle}>{copy.subtitle}</Text>
      </View>
      <View style={styles.actions}>
        <View style={styles.formHeading}>
          <Text accessibilityRole="header" style={styles.formTitle}>{register ? registrationCopy.consumerTitle : verifying && !changeAccount ? copy.verify : copy.title}</Text>
          <Text style={styles.body}>{register ? registrationCopy.consumerHint : verifying && !changeAccount ? copy.verifyHint : phoneSignInCopy.intro}</Text>
        </View>
        {pendingDestination ? <Text style={styles.pending}><Text style={styles.caption}>{copy.pending}</Text>{pendingDestination}</Text> : null}
        {register ? <PhoneRegistrationForm adapter={mobilePhoneRegistration} /> : !verifying || changeAccount ? <PhoneSignInForm adapter={pendingPhoneAdapter} /> : null}
        <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ disabled: busy }} onPress={() => setRegister(!register)} style={styles.secondary}><Text style={styles.secondaryText}>{register ? registrationCopy.back : "没有账号？手机号注册"}</Text></Pressable>
        {!register && verifying && !changeAccount ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
          onPress={() => void (verifying ? session.verify() : session.signIn())}
          style={({ pressed }) => [styles.primary, (busy || pressed) && styles.dimmed]}>
          {busy ? <ActivityIndicator accessible={false} color={colors.inverse} /> : null}
          <Text style={styles.primaryText}>{busy ? (session.operation === "sign-in" ? copy.busy : copy.checking) : verifying ? copy.verify : copy.action}</Text>
        </Pressable> : null}
        {verifying && !changeAccount ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => setChangeAccount(true)} style={styles.secondary}><Text style={styles.secondaryText}>{copy.changeAccount}</Text></Pressable> : null}
        {!register && <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ disabled: busy }} onPress={() => void session.signIn()} style={styles.secondary}><Text style={styles.secondaryText}>{phoneSignInCopy.browserFallback}</Text></Pressable>}
        <Pressable accessibilityRole="button" onPress={onBack} style={styles.secondary}><Text style={styles.secondaryText}>{copy.returning}</Text></Pressable>
      </View>
      {error ? <View accessibilityLiveRegion="polite" style={styles.error}>
        <Text accessibilityRole="header" style={styles.errorTitle}>{copy.error}</Text>
        <Text style={styles.body}>{verifying ? copy.verifyRetryHint : copy.retryHint}</Text>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: detailsVisible }} onPress={() => setDetailsVisible(value => !value)} style={styles.secondary}>
          <Text style={styles.secondaryText}>{detailsVisible ? copy.hideDetails : copy.details}</Text>
        </Pressable>
        {detailsVisible ? <Text selectable style={styles.caption}>{session.message}</Text> : null}
      </View> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.loginCanvas },
  content: { flexGrow: 1, width: "100%", maxWidth: 520, alignSelf: "center", padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.xl },
  back: { width: touchTargets.minimum, height: touchTargets.minimum, marginLeft: spacing.sm, alignItems: "center", justifyContent: "center" },
  introduction: { gap: spacing.sm, alignItems: "center" },
  logoCrop: { width: "100%", height: 128, overflow: "hidden" },
  logoSource: { position: "absolute", width: 470.5, height: 836, top: -80 },
  logoFeather: { ...StyleSheet.absoluteFill, experimental_backgroundImage: brandGradients.loginLogoFeather },
  brand: { ...typography.display, color: colors.ink, textAlign: "center" },
  subtitle: { ...typography.body, color: colors.muted, textAlign: "center" },
  body: { ...typography.body, color: colors.muted },
  caption: { ...typography.small, color: colors.muted },
  pending: { ...typography.body, color: colors.ink, textAlign: "center" },
  actions: { gap: spacing.md, backgroundColor: colors.surface, borderRadius: radii.xl, padding: spacing.lg },
  formHeading: { gap: spacing.xs },
  formTitle: { ...typography.title, color: colors.ink },
  browserHint: { ...typography.small, color: colors.muted, textAlign: "center" },
  primary: { minHeight: 52, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.brandBlue, experimental_backgroundImage: brandGradients.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  primaryText: { ...typography.heading, color: colors.inverse },
  dimmed: { opacity: 0.6 },
  secondary: { minHeight: 48, paddingVertical: spacing.sm, justifyContent: "center", alignItems: "center" },
  secondaryText: { ...typography.label, color: colors.ink },
  error: { padding: spacing.md, backgroundColor: colors.surface, borderRadius: radii.md, gap: spacing.xs },
  errorTitle: { ...typography.heading, color: colors.ink },
});
