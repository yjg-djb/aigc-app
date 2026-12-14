import { useEffect, useMemo, useState } from "react";
import { NativeSignInForm } from "./NativeSignInForm.tsx";
import { createNativeSignIn, type NativeSignInAvailability } from "../../platform/auth/nativeSignIn.ts";
import { PhoneRegistrationForm } from "./PhoneRegistrationForm.tsx";
import { mobilePhoneRegistration } from "../../platform/auth/phoneRegistration.ts";
import { phoneRegistrationCopy as registrationCopy } from "../../shared/messages/phoneRegistration.ts";
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { phoneSignInCopy } from "../../shared/messages/phoneSignIn.ts";
import { nativeSignInCopy } from "../../shared/messages/nativeSignIn.ts";

const copy = zhCN.signIn;
// In-app sign-in (one page: SMS code, password, SMS reset) is the primary sign-in & expired-session re-auth surface
// whenever the API offers it. The legacy fallback stays reachable only when native availability is unavailable or offline.

export function SignInPanel({ onBack, pendingDestination }: { onBack: () => void; pendingDestination?: string }) {
  const session = useMobileSession();
  const [detailsVisible, setDetailsVisible] = useState(false);
  const [changeAccount, setChangeAccount] = useState(false);
  const [register, setRegister] = useState(false);
  const verifying = session.status === "unverified";
  const cancelled = "code" in session.accountRead && session.accountRead.code === "USER_CANCELLED";
  const expiredRetainedSession = verifying && session.accountRead.status === "authentication-required" && !cancelled;
  const expiredReauth = expiredRetainedSession
    || session.status === "authenticated"
    || (session.status === "signed-out"
      && session.accountRead.status === "authentication-required"
      && !cancelled
      && session.accountRead.code !== "AUTHENTICATION_REQUIRED");
  const error = !cancelled && (session.accountRead.status === "error" || session.accountRead.status === "offline"
    || (session.accountRead.status === "authentication-required" && (verifying || session.accountRead.code !== "AUTHENTICATION_REQUIRED")));
  const busy = session.busy || session.status === "booting";
  const back = () => { if (register) setRegister(false); else if (changeAccount) setChangeAccount(false); else onBack(); };
  const native = useMemo(() => createNativeSignIn(), []);
  const [availability, setAvailability] = useState<NativeSignInAvailability | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    native.availability(controller.signal).then(value => { if (!controller.signal.aborted) setAvailability(value); }, () => undefined);
    return () => controller.abort();
  }, [native]);
  // Expired retained sessions go straight into the in-app phone form instead of bouncing to the browser or verify loop.
  const inApp = availability !== null && !register && (!verifying || changeAccount || expiredRetainedSession);

  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.screen}>
    <Pressable accessibilityLabel={register ? registrationCopy.back : copy.returning} accessibilityRole="button" onPress={back} style={styles.back}><AppIcon name="back" size={24} color={colors.ink} /></Pressable>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <View style={styles.introduction}>
        <View accessible accessibilityRole="image" accessibilityLabel={zhCN.brand.name} style={styles.logoFrame}>
          <Image accessible={false} source={require("../../../assets/ido-login-logo.png")} resizeMode="contain" style={styles.logo} />
        </View>
        <Text accessibilityRole="header" style={styles.brand}>{copy.tagline}</Text>
        <Text style={styles.subtitle}>{copy.subtitle}</Text>
      </View>
      <View style={[styles.actions, inApp && styles.inAppActions]}>
        {inApp ? <NativeSignInForm signIn={native} session={session} availability={availability}
          noticeBanner={expiredReauth ? nativeSignInCopy.expiredBanner : undefined} /> : null}
        {!inApp ? <View style={styles.formHeading}>
          <Text accessibilityRole="header" style={styles.formTitle}>{register ? registrationCopy.consumerTitle : verifying && !changeAccount ? copy.verify : copy.title}</Text>
          <Text style={styles.body}>{register ? registrationCopy.consumerHint : verifying && !changeAccount ? copy.verifyHint : phoneSignInCopy.browserHint}</Text>
        </View> : null}
        {pendingDestination ? <Text style={styles.pending}><Text style={styles.caption}>{copy.pending}</Text>{pendingDestination}</Text> : null}
        {register ? <PhoneRegistrationForm adapter={mobilePhoneRegistration} onSignIn={() => setRegister(false)} /> : null}
        {!register && !inApp ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
          accessibilityHint={verifying && !changeAccount ? copy.verifyHint : phoneSignInCopy.browserHint}
          onPress={() => void (verifying && !changeAccount ? session.verify() : session.signIn())}
          style={({ pressed }) => [styles.primary, (busy || pressed) && styles.dimmed]}>
          {busy ? <ActivityIndicator accessible={false} color={colors.inverse} /> : null}
          <Text style={styles.primaryText}>{busy ? (session.operation === "sign-in" ? copy.busy : copy.checking) : verifying && !changeAccount ? copy.verify : phoneSignInCopy.submit}</Text>
        </Pressable> : null}
        {!register && !inApp && cancelled && !busy ? <Text accessibilityLiveRegion="polite" style={styles.body}>{phoneSignInCopy.cancelled}</Text> : null}
        {!register && !inApp && verifying && !changeAccount ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => setChangeAccount(true)} style={styles.secondary}><Text style={styles.secondaryText}>{copy.changeAccount}</Text></Pressable> : null}
        {!register && !inApp && (!verifying || changeAccount) && <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ disabled: busy }} onPress={() => setRegister(true)} style={styles.secondary}><Text style={styles.secondaryText}>{registrationCopy.register}</Text></Pressable>}
      </View>
      {error && !inApp ? <View accessibilityLiveRegion="polite" style={styles.error}>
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
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { flexGrow: 1, width: "100%", maxWidth: 520, alignSelf: "center", paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.xl, gap: spacing.lg },
  back: { width: touchTargets.minimum, height: touchTargets.minimum, marginLeft: spacing.sm, alignItems: "center", justifyContent: "center" },
  introduction: { gap: spacing.xxs, alignItems: "center", paddingTop: spacing.xs, paddingBottom: spacing.xs },
  logoFrame: { width: "100%", height: 82, alignItems: "center", justifyContent: "center" },
  logo: { width: 156, height: 68 },
  brand: { ...typography.display, fontSize: 24, lineHeight: 30, letterSpacing: -0.4, color: colors.ink, textAlign: "center", marginTop: spacing.xxs },
  subtitle: { ...typography.small, color: colors.muted, textAlign: "center", letterSpacing: 0.3 },
  body: { ...typography.body, color: colors.muted },
  caption: { ...typography.small, color: colors.muted },
  pending: { ...typography.body, color: colors.ink, textAlign: "center" },
  actions: { gap: spacing.md },
  inAppActions: { flexGrow: 1 },
  formHeading: { gap: spacing.xs },
  formTitle: { ...typography.title, color: colors.ink },
  primary: { minHeight: 52, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  primaryText: { ...typography.heading, fontSize: 16, color: colors.inverse },
  dimmed: { opacity: 0.55 },
  secondary: { minHeight: 48, paddingVertical: spacing.sm, justifyContent: "center", alignItems: "center" },
  secondaryText: { ...typography.label, color: colors.ink },
  error: { padding: spacing.md, backgroundColor: "#F5F6F8", borderRadius: radii.md, gap: spacing.xs },
  errorTitle: { ...typography.heading, color: colors.ink },
});
