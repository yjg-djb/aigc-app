import { useEffect, useMemo, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useMobileSession } from "../../../src/platform/auth/MobileSessionProvider.tsx";
import { colors, spacing, typography } from "../../../src/shared/theme/tokens";
import { createFirstPartyChallengeFlow, FirstPartyChallengeError } from "./firstPartyChallenge.ts";
import { createFirstPartyChallengeTransport } from "./firstPartyChallengeTransport.ts";
import type { PhoneSignInAdapter } from "./phoneSignInContract.ts";
import { PhoneSignInForm } from "./PhoneSignInForm.tsx";
import { phoneSignInCopy as copy } from "./phoneSignIn.ts";

type OtpPrompt = { submit(value: string): void; cancel(): void };
/** Connected development entry. Mount under existing MobileSessionProvider and
 * Safe Area. No default route or public configuration enables this spike. */
export function ConnectedPhoneSignInPanel({ configuration }: { configuration: { issuer: string; endpoint: string; clientId: string } }) {
  const { signInWithNativeChallenge } = useMobileSession();
  const { issuer, endpoint, clientId } = configuration;
  const [prompt, setPrompt] = useState<OtpPrompt | null>(null);
  const [otp, setOtp] = useState("");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => { if (state !== "active") { prompt?.cancel(); setOtp(""); } });
    return () => { subscription.remove(); prompt?.cancel(); };
  }, [prompt]);
  const adapter = useMemo<PhoneSignInAdapter>(() => {
    const transport = createFirstPartyChallengeTransport({ issuer, endpoint, clientId });
    return {
      passwordAvailable: true, smsAvailable: false,
      requestSms: async () => { throw new FirstPartyChallengeError("UNAVAILABLE"); },
      async submit(input, signal) {
        if (input.method !== "password") throw new FirstPartyChallengeError("UNAVAILABLE");
        const flow = createFirstPartyChallengeFlow(transport);
        const cancel = () => flow.cancel(); signal.addEventListener("abort", cancel, { once: true });
        try {
          await signInWithNativeChallenge(async challenge => {
            let result = await flow.password(input.phone, input.password, challenge);
            while (result.kind === "otp") {
              const expiresIn = result.expiresIn;
              const code = await new Promise<string>((resolve, reject) => {
                let settled = false;
                const finish = (value?: string) => {
                  if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener("abort", abort);
                  setPrompt(null); setOtp("");
                  if (value) resolve(value); else reject(new FirstPartyChallengeError("CANCELLED"));
                };
                const abort = () => finish();
                const timer = setTimeout(abort, expiresIn * 1000);
                signal.addEventListener("abort", abort, { once: true });
                if (signal.aborted) abort(); else setPrompt({ submit: value => { if (/^[0-9]{6,8}$/u.test(value)) finish(value); }, cancel: abort });
              });
              result = await flow.otp(code);
            }
            if (result.kind !== "code") throw new FirstPartyChallengeError(result.kind === "expired" ? "EXPIRED" : "UNAVAILABLE");
            return result.authorizationCode;
          }, signal);
        } finally { flow.cancel(); signal.removeEventListener("abort", cancel); }
      },
    };
  }, [issuer, endpoint, clientId, signInWithNativeChallenge]);
  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.root}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <View style={prompt ? styles.hidden : undefined} accessibilityElementsHidden={!!prompt} importantForAccessibility={prompt ? "no-hide-descendants" : "auto"}><PhoneSignInForm adapter={adapter} /></View>
      {prompt ? <View style={styles.content}>
        <Text accessibilityRole="header" style={styles.label}>{copy.secondFactor}</Text>
        <Text style={styles.label}>{copy.authenticatorHint}</Text>
        <TextInput accessibilityLabel={copy.authenticatorCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode"
          value={otp} onChangeText={setOtp} maxLength={8} style={styles.input} />
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !/^[0-9]{6,8}$/u.test(otp) }} disabled={!/^[0-9]{6,8}$/u.test(otp)} onPress={() => prompt.submit(otp)} style={styles.action}><Text style={styles.label}>{copy.verifyAndSignIn}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={prompt.cancel} style={styles.action}><Text style={styles.label}>{copy.cancel}</Text></Pressable>
      </View> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}
const styles = StyleSheet.create({ root: { flex: 1 }, content: { padding: spacing.lg, gap: spacing.md }, hidden: { display: "none" },
  label: { ...typography.body, color: colors.ink }, input: { minHeight: 48, borderWidth: 1, padding: spacing.md, color: colors.ink, borderColor: colors.muted }, action: { minHeight: 48, justifyContent: "center" } });
