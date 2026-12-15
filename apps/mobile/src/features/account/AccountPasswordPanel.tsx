import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { createNativeSignIn, type NativeSignInAvailability } from "../../platform/auth/nativeSignIn.ts";
import { NativeSignInForm } from "./NativeSignInForm.tsx";
import { describeMobileSessionError, type PasswordAccount } from "../../platform/auth/mobileOidcAdapter.ts";
import { accountPasswordMessages as copy } from "../../shared/messages/accountPassword.ts";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";

export function AccountPasswordPanel({ disabled, changePassword, sessionBinding, readPasswordAccount, changePasswordWithNativeChallenge, completed = false, onDone }: {
  disabled: boolean; completed?: boolean; changePassword: () => Promise<void>; sessionBinding?: string | null;
  readPasswordAccount?: (binding: string) => Promise<PasswordAccount>;
  changePasswordWithNativeChallenge?: (account: PasswordAccount, authorize: (challenge: string, signal: AbortSignal) => Promise<string>, signal: AbortSignal) => Promise<void>;
  onDone?: () => void;
}) {
  const signIn = useMemo(() => createNativeSignIn(), []);
  const [sms, setSms] = useState<{ account: PasswordAccount; availability: NativeSignInAvailability } | null>(null);
  const [loading, setLoading] = useState(Boolean(sessionBinding && readPasswordAccount));
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [smsDone, setSmsDone] = useState(false);
  useEffect(() => {
    if (!sessionBinding || !readPasswordAccount) return;
    const controller = new AbortController();
    setLoading(true); setLookupError(null); setUnavailable(null); setSms(null);
    void Promise.all([readPasswordAccount(sessionBinding), signIn.availability(controller.signal)]).then(([account, availability]) => {
      if (controller.signal.aborted) return;
      if (account.phone && availability.sms) setSms({ account, availability });
      else setUnavailable(account.phone ? copy.smsUnavailable : copy.phoneUnavailable);
    }).catch(error => { if (!controller.signal.aborted) setLookupError(describeMobileSessionError(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [sessionBinding, readPasswordAccount, signIn, revision]);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true), inFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const submit = async () => {
    if (disabled || inFlight.current) return;
    inFlight.current = true; setPending(true); setMessage(null); setFailed(false);
    try {
      await changePassword();
      if (mounted.current) setMessage(copy.success);
    } catch (error) {
      if (mounted.current) { setMessage(describeMobileSessionError(error)); setFailed(true); }
    } finally {
      inFlight.current = false;
      if (mounted.current) setPending(false);
    }
  };
  const busy = pending || disabled;
  const done = smsDone || completed || message === copy.success;
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
    {loading ? <ActivityIndicator accessibilityLabel={copy.verificationLoading} color={colors.ink} /> : null}
    {!done && (lookupError || unavailable) ? <View><Text accessibilityRole={lookupError ? "alert" : undefined} style={lookupError ? styles.error : styles.description}>{lookupError ?? unavailable}</Text>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => setRevision(value => value + 1)} style={styles.retry}><Text style={styles.description}>{copy.verificationRetry}</Text></Pressable></View> : null}
    {sms && sms.account.phone && changePasswordWithNativeChallenge && !done ? <NativeSignInForm disabled={busy || loading} signIn={signIn} availability={sms.availability}
      session={{ signInWithNativeChallenge: (authorize, signal) => changePasswordWithNativeChallenge(sms.account, authorize, signal) }}
      resetAccount={{ phone: sms.account.phone, onComplete: () => setSmsDone(true) }} onOtherMethod={() => undefined} /> : null}
    {done ? (
      <View accessibilityLiveRegion="polite" style={styles.doneCard}>
        <View accessible={false} style={styles.doneBadge}><Text style={styles.doneBadgeMark}>✓</Text></View>
        <Text style={styles.doneHeading}>密码已修改</Text>
        <Text style={styles.doneSubtitle}>{copy.success}</Text>
        {onDone ? (
          <Pressable accessibilityRole="button" onPress={onDone} style={({ pressed }) => [styles.doneButton, pressed && styles.pressed]}>
            <Text style={styles.buttonText}>返回账号与安全</Text>
          </Pressable>
        ) : null}
      </View>
    ) : <>
      <Text style={styles.description}>{sms ? copy.browserAlternative : copy.description}</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || loading, busy: pending }} disabled={busy || loading}
        onPress={() => void submit()} style={({ pressed }) => [sms ? styles.secondary : styles.button, (busy || loading) && styles.disabled, pressed && !busy && styles.pressed]}>
        {pending ? <ActivityIndicator color={sms ? colors.ink : colors.inverse} /> : null}
        <Text style={[styles.buttonText, sms && styles.secondaryText]}>{pending ? copy.working : sms ? copy.browserAction : copy.action}</Text>
      </Pressable>
      {message ? <Text accessibilityLiveRegion="polite" style={[styles.message, failed && styles.error]}>{message}</Text> : null}
    </>}
  </View>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.lg, gap: spacing.md },
  title: { ...typography.heading, color: colors.ink },
  description: { ...typography.body, color: colors.secondaryInk },
  button: { minHeight: 52, borderRadius: radii.md, padding: spacing.md, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", backgroundColor: colors.ink },
  buttonText: { ...typography.label, color: colors.inverse, flexShrink: 1, textAlign: "center" },
  retry: { minHeight: 44, justifyContent: "center", paddingVertical: spacing.sm },
  secondary: { minHeight: 44, flexDirection: "row", gap: spacing.sm, paddingVertical: spacing.sm, alignItems: "center", justifyContent: "center" },
  secondaryText: { color: colors.ink },
  disabled: { opacity: 0.5 }, pressed: { opacity: 0.76 },
  message: { ...typography.small, color: colors.teal }, error: { color: colors.rose },
  doneCard: { alignItems: "center", paddingVertical: spacing.md, gap: spacing.sm },
  doneBadge: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.teal, alignItems: "center", justifyContent: "center" },
  doneBadgeMark: { color: colors.inverse, fontSize: 22, fontWeight: "800" },
  doneHeading: { ...typography.heading, color: colors.ink },
  doneSubtitle: { ...typography.small, color: colors.secondaryInk, textAlign: "center" },
  doneButton: { width: "100%", minHeight: 48, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: spacing.xs },
});
