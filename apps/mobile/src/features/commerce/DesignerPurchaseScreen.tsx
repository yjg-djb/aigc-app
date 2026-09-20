import { useLayoutEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import type { ConfirmedDesign } from "../../shared/ai/agentClient/types.ts";
import { createDesignerPurchaseClient, type PurchaseContext, type PurchaseQuote } from "../../shared/ai/designerPurchaseClient.ts";
import { designerPurchaseCopy as copy } from "../../shared/messages/designerPurchase.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { DesignerOrderPanel } from "./DesignerOrderPanel.tsx";

/** Mounted for one account/confirmation; prices are observations, never order authority. */
export function DesignerPurchaseScreen({ binding, confirmed, onBack }: { binding: string; confirmed: ConfirmedDesign; onBack: () => void }) {
  const gate = useScreenRequestGate(), epoch = useRef(0), inFlight = useRef(false);
  const [context, setContext] = useState<PurchaseContext | null>(null), [variant, setVariant] = useState<string | null>(null), [quantity, setQuantity] = useState(1);
  const [quote, setQuote] = useState<PurchaseQuote | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [locked, setLocked] = useState(false);
  const scope = `${binding}:${confirmed.confirmationId}:${gate.active}:${gate.revision}`;
  const [observedScope, setObservedScope] = useState(scope);
  if (observedScope !== scope) { setObservedScope(scope); setBusy(false); setQuote(null); setError(false); }
  useLayoutEffect(() => { const counter = epoch; counter.current++; inFlight.current = false;
    return () => { counter.current++; }; }, [scope]);
  async function load(mode: "context" | "quote") {
    if (!gate.isActive() || inFlight.current || locked) return;
    const ticket = ++epoch.current;
    const fence = () => { if (ticket !== epoch.current || !gate.isActive()) throw Error("PURCHASE_SCREEN_INACTIVE"); };
    const client = createDesignerPurchaseClient({ requestWithMetadata: (path, options) => gate.client.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    inFlight.current = true; setBusy(true); setError(false); setQuote(null);
    try {
      if (mode === "context") { setContext(null); setVariant(null); const next = await client.context(confirmed); fence(); setContext(next); }
      else if (context) { const next = await client.quote({ designVersionId: context.designVersionId, variantId: variant, quantity }); fence(); setQuote(next); }
    } catch { if (ticket === epoch.current && gate.isActive()) setError(true); }
    finally { if (ticket === epoch.current) { inFlight.current = false; setBusy(false); } }
  }
  const changeQuantity = (next: number) => { epoch.current++; setQuantity(next); setQuote(null); setError(false); };
  const shownQuote = gate.active ? quote : null;
  return <ScrollView contentContainerStyle={styles.content}>
    <Action label={copy.back} onPress={onBack} />
    <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
    <Action label={copy.load} disabled={locked || busy || !gate.active} onPress={() => void load("context")} />
    {busy ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.loading}</Text> : null}
    {error && gate.active ? <Text accessibilityRole="alert" style={styles.body}>{copy.failure}</Text> : null}
    {context ? <View style={styles.card}>
      <Text style={styles.body}>{copy.variant}</Text>
      {context.variants.length ? context.variants.map(item => <Action key={item.id} label={item.name} selected={variant === item.id} disabled={locked || busy || !gate.active}
        onPress={() => { epoch.current++; setVariant(item.id); setQuote(null); setError(false); }} />) : <Text style={styles.body}>{copy.standard}</Text>}
      <Text style={styles.body}>{copy.quantity} · {quantity}</Text>
      <Action label={copy.less} disabled={locked || busy || !gate.active || quantity <= 1} onPress={() => changeQuantity(quantity - 1)} />
      <Action label={copy.more} disabled={locked || busy || !gate.active || quantity >= 99} onPress={() => changeQuantity(quantity + 1)} />
      <Action label={copy.quote} disabled={locked || busy || !gate.active || context.variantRequired && variant === null} onPress={() => void load("quote")} />
    </View> : null}
    {shownQuote ? <View accessibilityLiveRegion="polite" style={styles.card}>
      <Text style={styles.title}>{copy.total} ¥{(shownQuote.totalMinor / 100).toFixed(2)}</Text>
      <Text style={styles.body}>{copy.unit} ¥{(shownQuote.unitPriceMinor / 100).toFixed(2)}</Text>
      <Text style={styles.body}>{copy.shipping} ¥{(shownQuote.shippingFeeMinor / 100).toFixed(2)}</Text>
      <Text style={styles.body}>{shownQuote.scope}</Text><Text style={styles.body}>{copy.note}</Text>
    </View> : null}
    <DesignerOrderPanel binding={binding} quote={shownQuote} onLock={() => setLocked(true)} />
  </ScrollView>;
}
function Action({ label, onPress, disabled = false, selected = false }: { label: string; onPress: () => void; disabled?: boolean; selected?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.action, selected && styles.selected, (disabled || pressed) && styles.dim]}><Text style={styles.body}>{selected ? `✓ ${label}` : label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md, backgroundColor: colors.canvas },
  card: { padding: spacing.md, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.lg },
  title: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.ink },
  action: { minHeight: touchTargets.minimum, padding: spacing.md, justifyContent: "center", borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm },
  selected: { backgroundColor: colors.softFill }, dim: { opacity: 0.5 },
});
