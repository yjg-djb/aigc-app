import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { NativeSignInError, nativePasswordAcceptable, normalizedMainlandPhone, type NativeSignIn, type NativeSignInAvailability,
  type NativeSignInSession } from "../../platform/auth/nativeSignIn.ts";
import { accountPasswordMessages } from "../../shared/messages/accountPassword.ts";
import { nativeSignInCopy as copy, nativeSignInErrors } from "../../shared/messages/nativeSignIn.ts";

export type NativeSignInMode = "code" | "password" | "reset";
type Challenge = { id: string; phone: string; purpose: "login" | "reset"; expires: number; resend: number };

/** Transient form state for the one-page sign-in. Secrets are cleared whenever the App leaves the foreground. */
export function useNativeSignInForm(signIn: NativeSignIn, session: NativeSignInSession, availability: NativeSignInAvailability, resetAccount?: { phone: string; onComplete: () => void }, disabled = false) {
  const [mode, setModeState] = useState<NativeSignInMode>(resetAccount ? "reset" : availability.sms ? "code" : "password");
  const [phone, setPhone] = useState(resetAccount?.phone.replace(/^\+86/u, "") ?? ""), [code, setCode] = useState(""), [password, setPassword] = useState(""), [newPassword, setNewPassword] = useState("");
  const [visible, setVisible] = useState(false), [consent, setConsent] = useState(false);
  const [challenge, setChallenge] = useState<Challenge | null>(null), [clock, setClock] = useState(Date.now);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);
  const resetInFlight = useRef(false);

  const clearSecrets = () => { setCode(""); setPassword(""); setNewPassword(""); setVisible(false); };
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      // Leaving the App (often to read the SMS) keeps the sent code and its resend countdown: the server already
      // bounds the code to 5 minutes and one use. Passwords are still cleared, and an in-flight request is cancelled.
      if (state !== "active") { if (resetInFlight.current) setNotice(accountPasswordMessages.uncertain); active.current?.abort(); active.current = null; resetInFlight.current = false; setBusy(false); setPassword(""); setNewPassword(""); setVisible(false); }
    });
    return () => { subscription.remove(); active.current?.abort(); active.current = null; };
  }, []);
  useEffect(() => {
    if (!challenge) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [challenge]);

  async function run(task: (signal: AbortSignal) => Promise<void>, resettingPassword = false) {
    if (disabled || active.current) return;
    const controller = new AbortController(); active.current = controller;
    resetInFlight.current = resettingPassword;
    setBusy(true); setError(""); setNotice("");
    try { await task(controller.signal); }
    catch (cause) {
      if (controller.signal.aborted) return;
      const failure = cause instanceof NativeSignInError ? cause.code : "UNAVAILABLE";
      if (failure !== "CANCELLED") setError(nativeSignInErrors[failure] + (resettingPassword && failure === "UNAVAILABLE" ? ` ${accountPasswordMessages.uncertain}` : ""));
      // A code that was used (or refused for consent) cannot be retried; ask for a new one.
      if (failure === "INVALID_CODE" || failure === "CONSENT_REQUIRED") { setChallenge(null); setCode(""); }
    } finally { if (active.current === controller) { active.current = null; resetInFlight.current = false; setBusy(false); } }
  }
  const purpose = mode === "reset" ? "reset" : "login";
  const normalized = normalizedMainlandPhone(phone);
  const resendIn = challenge && challenge.purpose === purpose ? Math.max(0, Math.ceil((challenge.resend - clock) / 1000)) : 0;
  const codeReady = challenge !== null && challenge.purpose === purpose && challenge.phone === normalized && challenge.expires > Date.now();

  return {
    mode, phone, code, password, newPassword, visible, consent, busy, error, notice, resendIn, codeSent: codeReady,
    setMode(next: NativeSignInMode) { if (disabled || busy || active.current || resetAccount) return; setModeState(next); clearSecrets(); setError(""); setNotice(""); },
    setPhone(value: string) { if (disabled || busy || active.current || resetAccount) return; setPhone(value); setCode(""); setChallenge(null); setError(""); },
    setCode(value: string) { if (disabled || busy || active.current) return; setCode(value.replace(/\D/gu, "").slice(0, 6)); setError(""); },
    setPassword(value: string) { if (disabled || busy || active.current) return; setPassword(value); setError(""); },
    setNewPassword(value: string) { if (disabled || busy || active.current) return; setNewPassword(value); setError(""); },
    toggleVisible() { if (disabled || busy || active.current) return; setVisible(value => !value); },
    toggleConsent() { if (!disabled && !busy && !active.current) { setConsent(value => !value); setError(""); } },
    sendCode() {
      if (disabled || busy || active.current || resendIn > 0) return;
      if (!normalized) { setError(copy.invalidPhone); return; }
      void run(async signal => {
        const sent = await signIn.sendCode(normalized, purpose, signal);
        if (signal.aborted) return;
        const now = Date.now(); setClock(now);
        setChallenge({ id: sent.challengeId, phone: normalized, purpose, expires: now + sent.expiresInSeconds * 1000, resend: now + sent.resendAfterSeconds * 1000 });
        setNotice(copy.sent);
      });
    },
    submit() {
      if (disabled || busy || active.current) return;
      if (!normalized) { setError(copy.invalidPhone); return; }
      if (mode === "password") {
        if (!password) { setError(copy.emptyPassword); return; }
        const input = { phone: normalized, password }; clearSecrets();
        void run(async signal => { await signIn.signInWithPassword(session, input, signal); });
        return;
      }
      if (!codeReady) { setError(copy.requestCodeFirst); return; }
      if (!/^\d{6}$/u.test(code)) { setError(copy.invalidCode); return; }
      if (mode === "code" && !consent) { setError(copy.consentRequired); return; }
      if (mode === "reset" && !nativePasswordAcceptable(newPassword)) { setError(copy.weakPassword); return; }
      const proof = { phone: normalized, challengeId: challenge!.id, code };
      const chosen = newPassword; clearSecrets(); setChallenge(null);
      void run(async signal => {
        if (mode === "reset") { await signIn.resetPassword(session, { ...proof, newPassword: chosen }, signal); if (!signal.aborted) resetAccount?.onComplete(); }
        else {
          const result = await signIn.signInWithCode(session, { ...proof, consentVersion: consent ? availability.policy.version : null }, signal);
          if (signal.aborted) return;
          if (result.registered) setNotice(copy.registered);
        }
      }, mode === "reset");
    },
  };
}
