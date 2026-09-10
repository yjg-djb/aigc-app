import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { PhoneSignInAdapter } from "../../platform/auth/phoneSignInContract.ts";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens";
import { phoneSignInCopy as copy } from "../../shared/messages/phoneSignIn.ts";

/** Prepared form, only mount once a reviewed real adapter is available.
 * Parent owns its Safe Area + KeyboardAvoidingView + scroll container.
 */
export function PhoneSignInForm({ adapter }: { adapter: PhoneSignInAdapter }) {
  const [method, setMethod] = useState<"sms" | "password">(adapter.smsAvailable ? "sms" : "password");
  const [phone, setPhone] = useState("");
  const [secret, setSecret] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const [sms, setSms] = useState<{ phone: string; id: string; expires: number; resend: number } | null>(null);
  const active = useRef<AbortController | null>(null);
  const available = method === "sms" ? adapter.smsAvailable : adapter.passwordAvailable;
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") {
        active.current?.abort(); active.current = null;
        setBusy(false); setSecret(""); setVisible(false); setSms(null);
      }
    });
    return () => { subscription.remove(); active.current?.abort(); active.current = null; };
  }, [adapter]);
  useEffect(() => {
    if (!sms) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sms]);
  const normalized = phone.trim().replace(/^\+86/u, "");
  const remaining = sms ? Math.max(0, Math.ceil((sms.resend - clock) / 1000)) : 0;
  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController(); active.current = controller; setBusy(true); setError("");
    try { await operation(controller.signal); }
    catch { if (!controller.signal.aborted) setError(copy.failed); }
    finally { if (active.current === controller) { active.current = null; setBusy(false); } }
  }
  const validPhone = () => {
    if (/^1[3-9][0-9]{9}$/u.test(normalized)) return true;
    setError(copy.invalidPhone); return false;
  };
  function requestSms() {
    if (!adapter.smsAvailable || busy || remaining > 0 || !validPhone()) return;
    void run(async signal => {
      const result = await adapter.requestSms(`+86${normalized}`, signal);
      if (signal.aborted) return;
      if (!result.challengeId || !Number.isInteger(result.expiresInSeconds) || result.expiresInSeconds < 1 || result.expiresInSeconds > 300
        || !Number.isInteger(result.resendAfterSeconds) || result.resendAfterSeconds < 1 || result.resendAfterSeconds > 300) throw Error("Invalid SMS receipt");
      const now = Date.now(); setClock(now);
      setSms({ phone: normalized, id: result.challengeId, expires: now + result.expiresInSeconds * 1000, resend: now + result.resendAfterSeconds * 1000 });
    });
  }
  function submit() {
    if (!available || busy || !validPhone()) return;
    if (!secret || method === "sms" && !/^[0-9]{6}$/u.test(secret)) { setError(method === "sms" ? copy.invalidCode : copy.emptyPassword); return; }
    if (method === "sms" && (!sms || sms.phone !== normalized || sms.expires <= Date.now())) { setError(copy.requestFirst); return; }
    const input = method === "password" ? { method, phone: `+86${normalized}`, password: secret } as const
      : { method, phone: `+86${normalized}`, code: secret, challengeId: sms!.id } as const;
    setSecret(""); setVisible(false);
    void run(signal => adapter.submit(input, signal));
  }
  function switchMethod(next: "sms" | "password") {
    if (busy) return;
    setMethod(next); setSecret(""); setVisible(false); setError("");
  }
  return <View style={styles.form}>
    <View style={styles.methods}>
      {(["sms", "password"] as const).map(option => <Pressable key={option} accessibilityRole="button"
        accessibilityState={{ selected: method === option, disabled: busy }} disabled={busy} onPress={() => switchMethod(option)} style={styles.action}>
        <Text style={method === option ? styles.selected : styles.label}>{option === "sms" ? copy.sms : copy.password}</Text>
      </Pressable>)}
    </View>
    <Text style={styles.label}>{copy.phone}</Text>
    <TextInput accessibilityLabel={copy.phone} value={phone} editable={!busy} onChangeText={value => { setPhone(value); setSecret(""); setSms(null); setError(""); }}
      keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" autoCorrect={false} maxLength={16} style={styles.input} />
    <Text style={styles.label}>{method === "sms" ? copy.code : copy.passwordLabel}</Text>
    <TextInput key={method} accessibilityLabel={method === "sms" ? copy.code : copy.passwordLabel} value={secret} editable={!busy && available}
      onChangeText={setSecret} secureTextEntry={method === "password" && !visible} autoCapitalize="none" autoCorrect={false}
      autoComplete={method === "sms" ? "sms-otp" : "current-password"} textContentType={method === "sms" ? "oneTimeCode" : "password"}
      keyboardType={method === "sms" ? "number-pad" : "default"} maxLength={method === "sms" ? 6 : 4096} returnKeyType="go" onSubmitEditing={submit} style={styles.input} />
    {method === "password" ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => setVisible(value => !value)} style={styles.action}><Text style={styles.label}>{visible ? copy.hide : copy.show}</Text></Pressable>
      : <Pressable accessibilityRole="button" disabled={busy || !available || remaining > 0} onPress={requestSms} style={styles.action}><Text style={styles.label}>{remaining > 0 ? `${remaining}${copy.resendSeconds}` : copy.send}</Text></Pressable>}
    {!available ? <Text style={styles.hint}>{method === "sms" ? copy.smsUnavailable : copy.passwordUnavailable}</Text> : null}
    {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.hint}>{error}</Text> : null}
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !available, busy }} disabled={busy || !available} onPress={submit}
      style={({ pressed }) => [styles.submit, (busy || !available || pressed) && styles.dimmed]}><Text style={styles.submitText}>{busy ? copy.busy : copy.submit}</Text></Pressable>
    <Text style={styles.hint}>{copy.remember}</Text>
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm }, methods: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  action: { minHeight: 48, paddingVertical: spacing.sm, justifyContent: "center" },
  selected: { ...typography.label, color: colors.brandBlue }, label: { ...typography.label, color: colors.ink },
  hint: { ...typography.small, color: colors.muted },
  input: { ...typography.body, minHeight: 48, padding: spacing.md, borderWidth: 1, borderColor: colors.muted, borderRadius: radii.md, color: colors.ink },
  submit: { minHeight: 52, padding: spacing.md, alignItems: "center", justifyContent: "center", backgroundColor: colors.brandBlue, borderRadius: radii.md },
  submitText: { ...typography.heading, color: colors.inverse }, dimmed: { opacity: 0.6 },
});
