import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { createDesignerCartClient, type DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { confirmedProductCopy as copy } from "../../shared/messages/confirmedProduct.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

export function DesignerCartPanel({ binding, onOpen }: { binding: string; onOpen: (item: DesignerCartItem) => void }) {
  const { active: focused, revision, client: apiClient, isActive } = useScreenRequestGate(), epoch = useRef(0), flight = useRef(false), pending = useRef<{ item: DesignerCartItem; key: string } | null>(null);
  const [items, setItems] = useState<readonly DesignerCartItem[]>([]), [error, setError] = useState(false), [busy, setBusy] = useState(focused), [attempt, setAttempt] = useState(0), [confirm, setConfirm] = useState<string | null>(null);
  const scope = `${binding}:${focused}:${revision}:${attempt}`, [observed, setObserved] = useState(scope);
  if (observed !== scope) { setObserved(scope); setItems([]); setError(false); setBusy(true); setConfirm(null); }
  useLayoutEffect(() => {
    const ticket = ++epoch.current; flight.current = false;
    const fence = () => { if (ticket !== epoch.current || !isActive()) throw Error("CART_SCOPE_CHANGED"); };
    if (focused) { void createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence).list()
      .then(next => { fence(); setItems(next); }).catch(() => { if (ticket === epoch.current && isActive()) setError(true); }).finally(() => { if (ticket === epoch.current) setBusy(false); }); }
    const counter = epoch; return () => { counter.current++; };
  }, [scope, binding, focused, apiClient, isActive]);
  async function remove(item: DesignerCartItem) {
    if (flight.current || !isActive()) return;
    if (pending.current && pending.current.item.id !== item.id) return;
    pending.current ??= { item, key: createSessionBoundIdempotencyKey(binding, "commerce-cart-delete") };
    const captured = pending.current, ticket = epoch.current;
    const fence = () => { if (ticket !== epoch.current || !isActive()) throw Error("CART_SCOPE_CHANGED"); };
    const client = createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    flight.current = true; setBusy(true); setError(false);
    try { await client.remove(captured.item, captured.key); const next = await client.list(); fence(); pending.current = null; setItems(next); setConfirm(null); }
    catch { if (ticket === epoch.current && isActive()) setError(true); }
    finally { if (ticket === epoch.current) { flight.current = false; setBusy(false); } }
  }
  return <ScrollView contentContainerStyle={styles.content}>
    {busy ? <ActivityIndicator accessibilityLabel={copy.cartLoad} /> : null}
    {error ? <Text accessibilityRole="alert" style={styles.body}>{copy.cartError}</Text> : null}
    {!busy && !error && !items.length ? <Text style={styles.body}>{copy.cartEmpty}</Text> : null}
    {items.map(item => <View key={item.id} style={styles.card}><Text style={styles.title}>{item.productName}</Text><Text style={styles.body}>{item.variantName ?? copy.standard} · {item.quantity} 件</Text>
      <Action label={copy.cartQuote} disabled={busy} onPress={() => onOpen(item)} />
      {confirm === item.id ? <><Action label={copy.removeConfirm} disabled={busy} onPress={() => void remove(item)} /><Action label={copy.cancel} disabled={busy} onPress={() => setConfirm(null)} /></> : <Action label={copy.remove} disabled={busy} onPress={() => setConfirm(item.id)} />}
    </View>)}
    <Action label={copy.retry} disabled={busy} onPress={() => setAttempt(value => value + 1)} />
  </ScrollView>;
}
function Action({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) { return <Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled }} onPress={onPress} style={({ pressed }) => [styles.action, (pressed || disabled) && styles.dim]}><Text style={styles.body}>{label}</Text></Pressable>; }
const styles = StyleSheet.create({ content: { padding: spacing.md, gap: spacing.md }, card: { padding: spacing.md, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.md }, title: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.ink }, action: { minHeight: touchTargets.minimum, padding: spacing.sm, justifyContent: "center" }, dim: { opacity: 0.5 } });
