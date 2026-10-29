import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { NativeSignIn, NativeSignInAvailability, NativeSignInSession } from "../../platform/auth/nativeSignIn.ts";
import { openRegistrationPolicy } from "../../platform/auth/phoneRegistration.ts";
import { nativeSignInCopy as copy } from "../../shared/messages/nativeSignIn.ts";
import { brandGradients, colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { useNativeSignInForm } from "./useNativeSignInForm.ts";

/** One page for SMS sign-in (first sign-in registers), password sign-in and SMS password reset.
 * Parent owns Safe Area, keyboard avoidance and scrolling. */
export function NativeSignInForm({ signIn, session, availability, onOtherMethod }: {
  signIn: NativeSignIn; session: NativeSignInSession; availability: NativeSignInAvailability; onOtherMethod: () => void;
}) {
  const form = useNativeSignInForm(signIn, session, availability);
  const [linkError, setLinkError] = useState("");
  const policy = (url: string) => { setLinkError(""); openRegistrationPolicy(url).catch(() => setLinkError(copy.linkFailed)); };
  const codeField = <View style={styles.inline}>
    <TextInput accessibilityLabel={copy.code} placeholder={copy.codePlaceholder} placeholderTextColor={colors.muted} value={form.code} onChangeText={form.setCode}
      editable={!form.busy} keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" maxLength={6} style={[styles.input, styles.grow]} />
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: form.busy || form.resendIn > 0 }} disabled={form.busy || form.resendIn > 0}
      onPress={form.sendCode} style={styles.sendButton}>
      <Text style={[styles.link, form.resendIn > 0 && styles.muted]}>{form.resendIn > 0 ? copy.resend(form.resendIn) : copy.send}</Text>
    </Pressable>
  </View>;
  const secret = (label: string, value: string, change: (value: string) => void, kind: "current-password" | "new-password") => <View style={styles.inline}>
    <TextInput accessibilityLabel={label} placeholder={kind === "new-password" ? copy.newPasswordHint : label} placeholderTextColor={colors.muted} value={value}
      onChangeText={change} editable={!form.busy} secureTextEntry={!form.visible} autoCapitalize="none" autoCorrect={false} autoComplete={kind}
      textContentType={kind === "new-password" ? "newPassword" : "password"} maxLength={64} returnKeyType="go" onSubmitEditing={form.submit} style={[styles.input, styles.grow]} />
    <Pressable accessibilityRole="button" accessibilityLabel={form.visible ? `${copy.hide}${label}` : `${copy.show}${label}`} onPress={form.toggleVisible} style={styles.sendButton}>
      <Text style={styles.link}>{form.visible ? copy.hide : copy.show}</Text>
    </Pressable>
  </View>;
  const submitLabel = form.busy ? copy.busy : form.mode === "code" ? copy.submitCode : form.mode === "password" ? copy.submitPassword : copy.submitReset;

  return <View style={styles.form}>
    {form.mode === "reset" ? <View style={styles.heading}>
      <Text accessibilityRole="header" style={styles.title}>{copy.resetTitle}</Text>
      <Text style={styles.hint}>{copy.resetHint}</Text>
    </View> : <View accessibilityRole="tablist" style={styles.tabs}>
      {(availability.sms ? ["code", "password"] as const : ["password"] as const).map(tab => <Pressable key={tab} accessibilityRole="tab"
        accessibilityState={{ selected: form.mode === tab, disabled: form.busy }} disabled={form.busy} onPress={() => form.setMode(tab)} style={styles.tab}>
        <Text style={[styles.tabText, form.mode === tab && styles.tabSelected]}>{tab === "code" ? copy.codeTab : copy.passwordTab}</Text>
        {form.mode === tab ? <View style={styles.tabBar} /> : null}
      </Pressable>)}
    </View>}
    {!availability.sms && form.mode === "password" ? <Text style={styles.hint}>{copy.smsComing}</Text> : null}
    <TextInput accessibilityLabel={copy.phone} placeholder={copy.phonePlaceholder} placeholderTextColor={colors.muted} value={form.phone} onChangeText={form.setPhone}
      editable={!form.busy} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={16} style={styles.input} />
    {form.mode === "password" ? secret(copy.password, form.password, form.setPassword, "current-password") : codeField}
    {form.mode === "reset" ? secret(copy.newPassword, form.newPassword, form.setNewPassword, "new-password") : null}
    {form.mode === "password" && availability.sms ? <Pressable accessibilityRole="button" onPress={() => form.setMode("reset")} style={styles.forgot}>
      <Text style={styles.link}>{copy.forgot}</Text>
    </Pressable> : null}
    {form.mode === "code" ? <View style={styles.consent}>
      <Pressable accessibilityRole="checkbox" accessibilityLabel={`${copy.consentPrefix}${copy.terms}${copy.and}${copy.privacy}`}
        accessibilityState={{ checked: form.consent, disabled: form.busy }} onPress={form.toggleConsent} hitSlop={12} style={[styles.box, form.consent && styles.boxChecked]}>
        {form.consent ? <AppIcon name="check" size={12} color={colors.inverse} /> : null}
      </Pressable>
      <Text style={styles.consentText}>{copy.consentPrefix}
        <Text accessibilityRole="link" onPress={() => policy(availability.policy.termsUrl)} style={styles.link}>{copy.terms}</Text>{copy.and}
        <Text accessibilityRole="link" onPress={() => policy(availability.policy.privacyUrl)} style={styles.link}>{copy.privacy}</Text>
      </Text>
    </View> : null}
    {form.error || linkError ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{form.error || linkError}</Text> : null}
    {form.notice && !form.error ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{form.notice}</Text> : null}
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: form.busy, busy: form.busy }} disabled={form.busy} onPress={form.submit}
      style={({ pressed }) => [styles.primary, (form.busy || pressed) && styles.dimmed]}>
      <Text style={styles.primaryText}>{submitLabel}</Text>
    </Pressable>
    {form.mode === "code" ? <Text style={styles.hint}>{copy.autoRegister}</Text> : null}
    {form.mode === "reset" ? <Pressable accessibilityRole="button" disabled={form.busy} onPress={() => form.setMode("password")} style={styles.secondary}>
      <Text style={styles.secondaryText}>{copy.backToSignIn}</Text>
    </Pressable> : <Pressable accessibilityRole="button" disabled={form.busy} onPress={onOtherMethod} style={styles.secondary}>
      <Text style={styles.muted}>{copy.otherMethod}</Text>
    </Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  heading: { gap: spacing.xs },
  title: { ...typography.title, color: colors.ink },
  tabs: { flexDirection: "row", gap: spacing.lg },
  tab: { minHeight: 44, justifyContent: "center", gap: spacing.xs },
  tabText: { ...typography.heading, color: colors.muted },
  tabSelected: { color: colors.ink },
  tabBar: { height: 3, borderRadius: radii.sm, backgroundColor: colors.brandBlue },
  inline: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  grow: { flex: 1 },
  input: { ...typography.body, minHeight: 48, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.loginCanvas, backgroundColor: colors.loginCanvas,
    borderRadius: radii.md, color: colors.ink },
  sendButton: { minHeight: 48, minWidth: 88, alignItems: "flex-end", justifyContent: "center" },
  link: { ...typography.label, color: colors.brandBlue },
  muted: { ...typography.label, color: colors.muted },
  forgot: { alignSelf: "flex-end", minHeight: 32, justifyContent: "center" },
  consent: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  box: { width: 18, height: 18, marginTop: 2, borderRadius: radii.xs / 2, borderWidth: 1, borderColor: colors.brandBlue, alignItems: "center", justifyContent: "center" },
  boxChecked: { backgroundColor: colors.brandBlue },
  consentText: { ...typography.small, color: colors.muted, flex: 1 },
  hint: { ...typography.small, color: colors.muted },
  error: { ...typography.small, color: colors.rose },
  primary: { minHeight: 52, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.brandBlue, experimental_backgroundImage: brandGradients.primary,
    alignItems: "center", justifyContent: "center" },
  primaryText: { ...typography.heading, color: colors.inverse },
  dimmed: { opacity: 0.6 },
  secondary: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  secondaryText: { ...typography.label, color: colors.ink },
});
