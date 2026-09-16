import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { createRegistrationController, openRegistrationPolicy, type PhoneRegistrationAdapter, type RegistrationField } from "../../platform/auth/phoneRegistration.ts";
import { phoneRegistrationCopy as copy } from "../../shared/messages/phoneRegistration.ts";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";

/** Parent owns Safe Area, keyboard avoidance and scrolling. Secrets remain transient. */
export function PhoneRegistrationForm({ adapter, onSignIn }: { adapter: PhoneRegistrationAdapter; onSignIn?: () => void }) {
  const controller = useMemo(() => createRegistrationController(adapter), [adapter]);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const [visible, setVisible] = useState(false), [clock, setClock] = useState(Date.now), [linkError, setLinkError] = useState("");
  useEffect(() => {
    void controller.load();
    const subscription = AppState.addEventListener("change", value => { if (value !== "active") { controller.pause(); setVisible(false); } });
    return () => { subscription.remove(); controller.pause(); };
  }, [controller]);
  useEffect(() => { if (!state.challenge) return; const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, [state.challenge]);
  const disabled = !state.availability?.available || state.busy || state.done;
  const resend = Math.max(0, Math.ceil(((state.challenge?.resend ?? 0) - clock) / 1000));
  const button = (label: string, action: () => void, off = false, primary = false) => <Pressable accessibilityRole="button" accessibilityState={{ disabled: off, busy: state.busy }} disabled={off} onPress={action}
    style={({ pressed }) => [styles.button, primary && styles.primary, (off || pressed) && styles.dimmed]}><Text style={[styles.label, primary && styles.primaryText]}>{label}</Text></Pressable>;
  const input = (field: RegistrationField, label: string) => <View key={field} style={styles.group}>
    <Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} accessibilityHint={state.fields[field] ?? (field === "password" ? copy.passwordHint : undefined)} value={state[field]} editable={!disabled}
      onChangeText={value => controller.set(field, value)} autoCapitalize="none" autoCorrect={false} secureTextEntry={(field === "password" || field === "confirmation") && !visible}
      keyboardType={field === "phone" ? "phone-pad" : field === "code" ? "number-pad" : "default"} autoComplete={field === "phone" ? "tel" : field === "code" ? "sms-otp" : "new-password"}
      maxLength={field === "phone" ? 16 : field === "code" ? 6 : 128} style={[styles.input, disabled && styles.dimmed]} />
    {field === "password" && <Text style={styles.body}>{copy.passwordHint}</Text>}
    {state.fields[field] && <Text accessibilityLiveRegion="polite" style={styles.body}>{state.fields[field]}</Text>}
  </View>;
  const policy = async (url: string) => { try { setLinkError(""); await openRegistrationPolicy(url); } catch { setLinkError("协议暂时无法打开，请稍后重试。"); } };
  if (state.done) return <View style={styles.form}><Text accessibilityRole="alert" style={styles.body}>{copy.consumerDone}</Text>{onSignIn && button(copy.signIn, onSignIn, false, true)}</View>;
  return <View style={styles.form}>
    {!state.availability?.available && <View style={styles.group}><Text accessibilityLiveRegion="polite" style={styles.body}>{state.availability === null && state.busy ? copy.loading : copy.unavailable}</Text>{button(copy.retry, () => void controller.load(), state.busy)}</View>}
    {(state.error || linkError) ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.body}>{state.error || linkError}</Text> : null}
    {state.availability?.available && <>
    {input("phone", copy.phone)}
    {button(state.busy ? copy.busy : resend > 0 ? `${resend} 秒后可重新获取` : copy.send, () => void controller.send(), disabled || resend > 0)}
    {state.challenge && <Text accessibilityLiveRegion="polite" style={styles.body}>{clock >= state.challenge.expires ? "验证码已过期，请重新获取。" : "验证码已发送，5 分钟内有效。"}</Text>}
    {input("code", copy.code)}{input("password", copy.password)}{input("confirmation", copy.confirmation)}
    {button(visible ? copy.hide : copy.show, () => setVisible(!visible), disabled)}
    {state.availability?.available && <View style={styles.group}>{button(copy.terms, () => void policy(state.availability!.policy!.termsUrl))}{button(copy.privacy, () => void policy(state.availability!.policy!.privacyUrl))}</View>}
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: state.consent, disabled }} disabled={disabled} onPress={() => controller.consent(!state.consent)} style={styles.button}><Text style={styles.label}>{state.consent ? "☑ " : "□ "}{copy.consent}</Text></Pressable>
    {button(state.busy ? copy.busy : copy.submit, () => void controller.submit(), disabled, true)}
    </>}
  </View>;
}
const styles = StyleSheet.create({
  form: { gap: spacing.md }, group: { gap: spacing.xs }, body: { ...typography.body, color: colors.muted }, label: { ...typography.label, color: colors.ink },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.muted, borderRadius: radii.md, padding: spacing.sm, ...typography.body, color: colors.ink, backgroundColor: colors.surface },
  button: { minHeight: 48, borderRadius: radii.md, padding: spacing.sm, justifyContent: "center", alignItems: "center" },
  primary: { backgroundColor: colors.brandBlue }, primaryText: { color: colors.inverse }, dimmed: { opacity: 0.5 },
});
