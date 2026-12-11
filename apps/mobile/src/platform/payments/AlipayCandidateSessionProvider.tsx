import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { useMobileSession } from "../auth/MobileSessionProvider.tsx";
import {
  clearRememberedAlipayConsent,
  computeSessionDraftScopeDigest,
  readRememberedAlipayConsent,
  resolveSessionDraftScope,
  writeRememberedAlipayConsent,
} from "../auth/localPreferenceStore.ts";
import { LEGAL_POLICY_VERSION } from "../../shared/legal/appLegalMetadata.ts";
import { PaymentSessionProvider } from "../../shared/payments/PaymentSessionProvider.tsx";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { mainAlipayBridge } from "./mainAlipayBridge.ts";
import { createMainAlipayRuntime, isMainAlipayCandidateAvailable } from "./mainAlipayRuntime.ts";
import { AlipayConsentContext } from "./useAlipayConsent.ts";

/** Imperative adapter state changes only in committed effects or explicit user events. */
function createSessionGate() {
  let activeBinding: string | null = null;
  let consent = false;
  return {
    currentSessionBinding: () => activeBinding,
    privacyAccepted: () => consent,
    commitBinding(value: string | null) { activeBinding = value; },
    setConsent(value: boolean) { consent = value; },
  };
}

/** Mounted inside the existing keyed account subtree. Remembers one-time consent per account scope and clears on logout or account switch. */
export function AlipayCandidateSessionProvider({ binding, children }: { readonly binding: string | null; readonly children: ReactNode }) {
  const session = useMobileSession();
  const activeBinding = session.status === "authenticated" && session.operation === null && session.accountRead.status === "ready"
    && session.account && !["deleted", "deletion_executing"].includes(session.account.profile.accountStatus) ? session.sessionBinding : null;
  const rawScope = resolveSessionDraftScope({ sessionBinding: binding, account: session.account });
  const scopeDigest = useMemo(() => (rawScope ? computeSessionDraftScopeDigest(rawScope) : null), [rawScope]);
  const gate = useMemo(() => ({ binding, state: createSessionGate() }), [binding]);
  const manualToggleRef = useRef<{ gate: typeof gate; toggled: boolean }>({ gate, toggled: false });
  const [acceptedState, setAcceptedState] = useState({ gate, value: false, remembered: false });
  const accepted = acceptedState.gate === gate && acceptedState.value;
  const remembered = acceptedState.gate === gate && acceptedState.remembered;
  useLayoutEffect(() => { gate.state.commitBinding(activeBinding); return () => { gate.state.commitBinding(null); }; }, [activeBinding, gate]);

  const options = useMemo(() => ({ module: mainAlipayBridge, platform: Platform.OS,
    apiBaseUrl: mobileApiConfiguration.status === "configured" ? mobileApiConfiguration.baseUrl : null,
    binding: gate.binding, currentSessionBinding: gate.state.currentSessionBinding,
    privacyAccepted: gate.state.privacyAccepted, client: mobileApi }), [gate]);
  const runtime = useMemo(() => createMainAlipayRuntime(options), [options]);
  const enabled = Boolean(binding && isMainAlipayCandidateAvailable(options));

  useEffect(() => {
    if (!enabled || !binding || !scopeDigest) return;
    let live = true;
    void readRememberedAlipayConsent(scopeDigest, LEGAL_POLICY_VERSION).then(stored => {
      if (!live || !stored) return;
      if (manualToggleRef.current.gate === gate && manualToggleRef.current.toggled) return;
      gate.state.setConsent(true);
      setAcceptedState({ gate, value: true, remembered: true });
    });
    return () => { live = false; };
  }, [binding, enabled, gate, scopeDigest]);

  const setAccepted = useCallback((value: boolean) => {
    if (!binding || gate.state.currentSessionBinding() !== binding) return;
    const next = value === true;
    manualToggleRef.current = { gate, toggled: true };
    gate.state.setConsent(next);
    setAcceptedState({ gate, value: next, remembered: false });
    if (next && scopeDigest) void writeRememberedAlipayConsent(scopeDigest, LEGAL_POLICY_VERSION);
    else if (!next) void clearRememberedAlipayConsent();
  }, [binding, gate, scopeDigest]);

  const contextValue = useMemo(() => ({ enabled, accepted, remembered, setAccepted }), [accepted, enabled, remembered, setAccepted]);
  return <AlipayConsentContext.Provider value={contextValue}>
    <PaymentSessionProvider binding={binding} runtime={runtime}>{children}</PaymentSessionProvider>
  </AlipayConsentContext.Provider>;
}
