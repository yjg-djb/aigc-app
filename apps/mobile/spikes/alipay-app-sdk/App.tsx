import { useLayoutEffect, useRef, useState } from "react";
import { Pressable, SafeAreaView, ScrollView, StatusBar, Text, View } from "react-native";
import { createSpikeWorkspace, type SpikeWorkspaceState } from "./src/workspace.ts";
import { spikeApi, spikeConfiguration, spikeSession } from "./src/platform/spikeRuntime.ts";
import { alipayNativeIncluded, createSpikePaymentRuntime } from "./src/platform/payments/spikePaymentRuntime.ts";
import { openAlipayPrivacy } from "./src/platform/privacy.ts";
import { PaymentPanel } from "./src/PaymentPanel";
import { Action } from "./src/ui";
import { styles } from "./src/styles";
import { copy } from "./src/messages.ts";
import type { PaymentRuntime } from "../../src/shared/payments/paymentRuntime.ts";
import type { PaymentRecoveryOwner } from "../../src/shared/payments/paymentRecoveryOwner.ts";

export default function App() {
  const workspace = useRef<ReturnType<typeof createSpikeWorkspace> | null>(null);
  const [state, setState] = useState<(SpikeWorkspaceState & { runtime: PaymentRuntime; owner: PaymentRecoveryOwner }) | null>(null);
  const [privacyError, setPrivacyError] = useState(false);
  useLayoutEffect(() => {
    const current = createSpikeWorkspace(spikeSession, spikeApi); workspace.current = current;
    let binding: string | null = null;
    let runtime = createSpikePaymentRuntime(spikeConfiguration, spikeApi, binding, current.currentBinding, () => current.getState().consent);
    const unsubscribe = current.subscribe(() => {
      const view = current.getState();
      if (view.binding !== binding) {
        binding = view.binding;
        runtime = createSpikePaymentRuntime(spikeConfiguration, spikeApi, binding, current.currentBinding, () => current.getState().consent);
      }
      setState({ ...view, runtime, owner: current.getPaymentRecoveryOwner() });
    });
    void current.restore();
    return () => { unsubscribe(); current.dispose(); if (workspace.current === current) workspace.current = null; };
  }, []);
  const binding = state?.binding ?? null;
  const consent = state?.consent ?? false;
  const toggleConsent = () => { const current = workspace.current; if (current) current.setConsent(!current.getState().consent); };
  const privacy = async () => { setPrivacyError(false); try { await openAlipayPrivacy(); } catch { setPrivacyError(true); } };
  const busy = !state || state.operation !== null;
  const loginReady = spikeConfiguration.oidcRegistrationVerified;
  const merchantReady = Boolean(spikeConfiguration.alipay?.testPaymentAuthorized);
  const order = state?.order;
  return <SafeAreaView style={[styles.root, { paddingTop: StatusBar.currentHeight ?? 0 }]}>
    <StatusBar barStyle="dark-content" />
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text><Text style={styles.body}>{copy.lead}</Text>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>{copy.setup}</Text>
        {!loginReady ? <Text style={styles.note}>{copy.loginMissing}</Text> : null}
        {!merchantReady ? <Text style={styles.note}>{copy.merchantMissing}</Text> : null}
        {!alipayNativeIncluded ? <Text style={styles.note}>{copy.nativeMissing}</Text> : null}
        {loginReady && merchantReady && alipayNativeIncluded ? <Text style={styles.note}>{copy.ready}</Text> : null}
      </View>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>{copy.account}</Text><Text style={styles.body}>{state?.accountName ?? copy.signedOut}</Text>
        {busy ? <Text accessibilityLiveRegion="polite" style={styles.note}>{copy.busy}</Text> : null}
        {state?.error ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>{state.error}</Text> : null}
        {!order ? <>
          <Action label={copy.signIn} disabled={busy || !loginReady} onPress={() => { void workspace.current?.signIn(); }} />
          <Action label={copy.verify} disabled={busy || !loginReady} onPress={() => { void workspace.current?.restore(); }} />
          <Action label={copy.signOut} disabled={busy || !binding} onPress={() => { void workspace.current?.signOut(); }} />
          <Action label={copy.clear} disabled={busy} onPress={() => { void workspace.current?.clearLocal(); }} />
        </> : null}
      </View>
      {binding ? <View style={styles.card}>
        <Action label={copy.privacy} onPress={() => { void privacy(); }} />
        {privacyError ? <Text accessibilityRole="alert" style={styles.error}>{copy.privacyError}</Text> : null}
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={toggleConsent} style={({ pressed }) => [styles.consent, pressed && styles.pressed]}>
          <Text style={styles.body}>{consent ? "☑ " : "□ "}{copy.consent}</Text>
        </Pressable>
        {!consent ? <Text style={styles.note}>{copy.noConsent}</Text> : null}
      </View> : null}
      {order && binding && state ? <PaymentPanel key={`${binding}:${order.id}`} order={order} binding={binding} runtime={state.runtime}
        owner={state.owner} onBack={() => workspace.current?.closeOrder()} /> : binding ? <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>{copy.orders}</Text>
        <Action label={copy.refresh} disabled={busy} onPress={() => { void workspace.current?.loadOrders(); }} />
        {!busy && state?.orders.length === 0 ? <Text style={styles.body}>{copy.empty}</Text> : null}
        {state?.orders.map(item => <Action key={item.id} label={`${item.number} · ${item.currency} ${item.total.toFixed(2)}`} disabled={busy}
          onPress={() => { void workspace.current?.openOrder(item.id); }} />)}
        {state?.nextCursor ? <Action label={copy.more} disabled={busy} onPress={() => { void workspace.current?.loadOrders(true); }} /> : null}
      </View> : null}
      <Text style={styles.note}>{copy.footer}</Text>
    </ScrollView>
  </SafeAreaView>;
}
