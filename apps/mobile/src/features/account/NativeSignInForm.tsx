import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { NativeSignIn, NativeSignInAvailability, NativeSignInSession } from "../../platform/auth/nativeSignIn.ts";
import { openRegistrationPolicy } from "../../platform/auth/phoneRegistration.ts";
import { accountPasswordMessages as passwordCopy } from "../../shared/messages/accountPassword.ts";
import { nativeSignInCopy as copy } from "../../shared/messages/nativeSignIn.ts";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { useNativeSignInForm } from "./useNativeSignInForm.ts";

/** One page for SMS sign-in (first sign-in registers), password sign-in and SMS password reset.
 * Parent owns Safe Area, keyboard avoidance and scrolling. Field actions (send code, show password) sit inside
 * their field, after a divider, so the inputs keep the full width. */
export function NativeSignInForm({ signIn, session, availability, onOtherMethod, resetAccount, disabled = false, noticeBanner }: {
  disabled?: boolean;
  noticeBanner?: string;
  resetAccount?: { phone: string; onComplete: () => void };
  signIn: NativeSignIn; session: NativeSignInSession; availability: NativeSignInAvailability; onOtherMethod?: () => void;
}) {
  const form = useNativeSignInForm(signIn, session, availability, resetAccount, disabled);
  const locked = form.busy || disabled;
  const [linkError, setLinkError] = useState("");
  const policy = (url: string) => { setLinkError(""); openRegistrationPolicy(url).catch(() => setLinkError(copy.linkFailed)); };
  const codeField = <View style={styles.field}>
    <TextInput accessibilityLabel={copy.code} placeholder={copy.codePlaceholder} placeholderTextColor={colors.muted} value={form.code} onChangeText={form.setCode}
      editable={!locked} keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" maxLength={6} style={styles.fieldInput} />
    <View style={styles.divider} />
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: locked || form.resendIn > 0 }} disabled={locked || form.resendIn > 0}
      onPress={form.sendCode} hitSlop={8} style={styles.fieldAction}>
      <Text style={[styles.actionLink, form.resendIn > 0 && styles.muted]}>{form.resendIn > 0 ? copy.resend(form.resendIn) : copy.send}</Text>
    </Pressable>
  </View>;
  const secret = (label: string, value: string, change: (value: string) => void, kind: "current-password" | "new-password") => <View style={styles.field}>
    <TextInput accessibilityLabel={label} placeholder={kind === "new-password" ? copy.newPasswordHint : label} placeholderTextColor={colors.muted} value={value}
      onChangeText={change} editable={!locked} secureTextEntry={!form.visible} autoCapitalize="none" autoCorrect={false} autoComplete={kind}
      textContentType={kind === "new-password" ? "newPassword" : "password"} maxLength={64} returnKeyType="go" onSubmitEditing={form.submit} style={styles.fieldInput} />
    <Pressable accessibilityRole="button" accessibilityLabel={form.visible ? `${copy.hide}${label}` : `${copy.show}${label}`} onPress={form.toggleVisible} disabled={locked} accessibilityState={{ disabled: locked }}
      hitSlop={8} style={styles.fieldAction}>
      <Text style={styles.muted}>{form.visible ? copy.hide : copy.show}</Text>
    </Pressable>
  </View>;
  const submitLabel = resetAccount ? form.busy ? passwordCopy.smsWorking : passwordCopy.smsAction : form.busy ? copy.busy : form.mode === "code" ? copy.submitCode : form.mode === "password" ? copy.submitPassword : copy.submitReset;

  return <View style={[styles.form, !resetAccount && styles.fullHeightForm]}>
    {noticeBanner ? <View accessibilityLiveRegion="polite" style={styles.expiredBanner}>
      <Text style={styles.expiredBannerText}>{noticeBanner}</Text>
    </View> : null}
    {form.mode === "reset" ? <View style={styles.heading}>
      <Text accessibilityRole="header" style={styles.title}>{resetAccount ? passwordCopy.smsTitle : copy.resetTitle}</Text>
      <Text style={styles.hint}>{resetAccount ? passwordCopy.smsDescription : copy.resetHint}</Text>
    </View> : <View accessibilityRole="tablist" style={styles.tabs}>
      {(availability.sms ? ["code", "password"] as const : ["password"] as const).map(tab => <Pressable key={tab} accessibilityRole="tab"
        accessibilityState={{ selected: form.mode === tab, disabled: locked }} disabled={locked} onPress={() => form.setMode(tab)} style={styles.tab}>
        <Text style={[styles.tabText, form.mode === tab && styles.tabSelected]}>{tab === "code" ? copy.codeTab : copy.passwordTab}</Text>
        {form.mode === tab ? <View style={styles.tabBar} /> : null}
      </Pressable>)}
    </View>}
    {!availability.sms && form.mode === "password" ? <Text style={styles.hint}>{copy.smsComing}</Text> : null}
    <View style={styles.fields}>
      <View style={styles.field}>
        <Text style={styles.prefix}>{copy.countryCode}</Text>
        <View style={styles.divider} />
        <TextInput accessibilityLabel={copy.phone} placeholder={copy.phonePlaceholder} placeholderTextColor={colors.muted} value={form.phone} onChangeText={form.setPhone}
          editable={!locked && !resetAccount} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={16} style={styles.fieldInput} />
      </View>
      {form.mode === "password" ? secret(copy.password, form.password, form.setPassword, "current-password") : codeField}
      {form.mode === "reset" ? secret(copy.newPassword, form.newPassword, form.setNewPassword, "new-password") : null}
      {form.mode === "password" && availability.sms ? <Pressable accessibilityRole="button" disabled={locked} onPress={() => form.setMode("reset")} style={styles.forgot}>
        <Text style={styles.forgotText}>{copy.forgot}</Text>
      </Pressable> : null}
    </View>
    {form.error || linkError ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{form.error || linkError}</Text> : null}
    {form.notice && !form.error ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{form.notice}</Text> : null}
    <View style={styles.ctaGroup}>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: locked, busy: form.busy }} disabled={locked} onPress={form.submit}
        style={({ pressed }) => [styles.primary, (locked || pressed) && styles.dimmed]}>
        <Text style={styles.primaryText}>{submitLabel}</Text>
      </Pressable>
      {!resetAccount && form.mode === "code" ? <Text style={styles.autoRegisterNote}>{copy.autoRegisterNote}</Text> : null}
    </View>
    {resetAccount ? null : form.mode === "reset" ? <Pressable accessibilityRole="button" disabled={locked} onPress={() => form.setMode("password")} style={styles.secondary}>
      <Text style={styles.secondaryText}>{copy.backToSignIn}</Text>
    </Pressable> : onOtherMethod ? <Pressable accessibilityRole="button" disabled={locked} onPress={onOtherMethod} style={styles.other}>
      <View style={styles.rule} />
      <Text style={styles.muted}>{copy.otherMethod}</Text>
      <View style={styles.rule} />
    </Pressable> : null}
    {form.mode === "code" ? <View style={[styles.consent, !resetAccount && styles.bottomConsent]}>
      <Pressable accessibilityRole="checkbox" accessibilityLabel={`${copy.consentPrefix}${copy.terms}${copy.and}${copy.privacy}`}
        accessibilityState={{ checked: form.consent, disabled: locked }} onPress={form.toggleConsent} disabled={locked} hitSlop={12} style={[styles.box, form.consent && styles.boxChecked]}>
        {form.consent ? <AppIcon name="check" size={11} color={colors.inverse} /> : null}
      </Pressable>
      <Text style={styles.consentText}>{copy.consentPrefix}{" "}
        <Text accessibilityRole="link" onPress={() => policy(availability.policy.termsUrl)} style={styles.policyLink}>{copy.terms}</Text>{copy.consentJoiner}
        <Text accessibilityRole="link" onPress={() => policy(availability.policy.privacyUrl)} style={styles.policyLink}>{copy.privacy}</Text>
      </Text>
    </View> : form.mode === "password" ? <View style={[styles.consent, !resetAccount && styles.bottomConsent]}>
      <Text style={styles.consentText}>登录前可查阅{" "}
        <Text accessibilityRole="link" onPress={() => policy(availability.policy.termsUrl)} style={styles.policyLink}>{copy.terms}</Text>{copy.consentJoiner}
        <Text accessibilityRole="link" onPress={() => policy(availability.policy.privacyUrl)} style={styles.policyLink}>{copy.privacy}</Text>
      </Text>
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  fullHeightForm: { flexGrow: 1 },
  expiredBanner: {
    backgroundColor: "#FEF3C7",
    borderRadius: radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  expiredBannerText: {
    ...typography.small,
    color: "#B45309",
    fontWeight: "600",
  },
  heading: { gap: spacing.xs },
  title: { ...typography.title, color: colors.ink },
  tabs: {
    flexDirection: "row",
    gap: spacing.xl,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    marginBottom: spacing.xs,
  },
  tab: { minHeight: 44, justifyContent: "center", paddingBottom: spacing.xs, position: "relative" },
  tabText: { ...typography.heading, fontSize: 16, fontWeight: "500", color: colors.muted },
  tabSelected: { color: colors.ink, fontWeight: "700" },
  tabBar: { position: "absolute", left: 0, right: 0, bottom: 0, height: 2.5, borderRadius: radii.pill, backgroundColor: colors.ink },
  fields: { gap: 12 },
  field: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: spacing.md, borderRadius: radii.md, backgroundColor: "#F5F6F8" },
  fieldInput: { ...typography.body, flex: 1, minWidth: 0, minHeight: 52, paddingVertical: spacing.xs, color: colors.ink },
  fieldAction: { maxWidth: "48%", flexShrink: 1, minHeight: 44, paddingLeft: spacing.xs, justifyContent: "center" },
  prefix: { ...typography.body, fontWeight: "700", color: colors.ink, paddingRight: spacing.sm },
  divider: { width: 1, height: 16, backgroundColor: colors.strongLine, marginRight: spacing.sm },
  actionLink: { ...typography.label, color: colors.ink },
  policyLink: { ...typography.small, fontWeight: "600", color: colors.ink },
  muted: { ...typography.label, color: colors.muted, fontWeight: "500" },
  forgot: { alignSelf: "flex-end", minHeight: 32, marginTop: -spacing.xxs, justifyContent: "center" },
  forgotText: { ...typography.small, fontWeight: "500", color: colors.muted },
  ctaGroup: { marginTop: spacing.xs, gap: spacing.sm },
  consent: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  bottomConsent: { marginTop: "auto", paddingTop: spacing.xl },
  box: { width: 18, height: 18, marginTop: 1, borderRadius: 9, borderWidth: 1.5, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  boxChecked: { backgroundColor: colors.ink, borderColor: colors.ink },
  consentText: { ...typography.small, fontSize: 12, lineHeight: 19, color: colors.muted, flex: 1 },
  autoRegisterNote: { ...typography.caption, color: colors.muted, textAlign: "center" },
  hint: { ...typography.small, color: colors.muted },
  error: { ...typography.small, color: colors.rose },
  primary: { minHeight: 52, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  primaryText: { ...typography.heading, fontSize: 16, color: colors.inverse },
  dimmed: { opacity: 0.55 },
  secondary: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  secondaryText: { ...typography.label, color: colors.ink },
  other: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: spacing.md },
  rule: { flex: 1, height: 1, backgroundColor: colors.line },
});
