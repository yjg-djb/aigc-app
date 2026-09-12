import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { useMobileSession } from "../auth/MobileSessionProvider.tsx";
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

/** Mounted inside the existing keyed account subtree. Consent is volatile and account-owned. */
export function AlipayCandidateSessionProvider({ binding, children }: { readonly binding: string | null; readonly children: ReactNode }) {
  const session = useMobileSession();
  const activeBinding = session.status === "authenticated" && session.operation === null && session.accountRead.status === "ready"
    && session.account && !["deleted", "deletion_executing"].includes(session.account.profile.accountStatus) ? session.sessionBinding : null;
  const gate = useMemo(() => ({ binding, state: createSessionGate() }), [binding]);
  const [acceptedState, setAcceptedState] = useState({ gate, value: false });
  const accepted = acceptedState.gate === gate && acceptedState.value;
  useLayoutEffect(() => { gate.state.commitBinding(activeBinding); return () => { gate.state.commitBinding(null); }; }, [activeBinding, gate]);
  const setAccepted = useCallback((value: boolean) => { gate.state.setConsent(value === true); setAcceptedState({ gate, value: value === true }); }, [gate]);
  const options = useMemo(() => ({ module: mainAlipayBridge, platform: Platform.OS,
    apiBaseUrl: mobileApiConfiguration.status === "configured" ? mobileApiConfiguration.baseUrl : null,
    binding: gate.binding, currentSessionBinding: gate.state.currentSessionBinding,
    privacyAccepted: gate.state.privacyAccepted, client: mobileApi }), [gate]);
  const runtime = useMemo(() => createMainAlipayRuntime(options), [options]);
  const enabled = Boolean(binding && isMainAlipayCandidateAvailable(options));
  return <AlipayConsentContext.Provider value={{ enabled, accepted, setAccepted }}>
    <PaymentSessionProvider binding={binding} runtime={runtime}>{children}</PaymentSessionProvider>
  </AlipayConsentContext.Provider>;
}
