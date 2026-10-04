import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createDesignerCartClient, type DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { confirmedProductCopy as copy } from "../../shared/messages/confirmedProduct.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { createDesignerCartRemovalController } from "./designerCartRemovalController.ts";

export function DesignerCartPanel({ binding, onOpen: openItem }: { binding: string; onOpen: (item: DesignerCartItem) => void }) {
  const { active: focused, revision, client: apiClient, isActive } = useScreenRequestGate();
  const controller = useMemo(() => createDesignerCartRemovalController(binding), [binding]);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const { items, error, busy, confirm, lease } = snapshot;
  useLayoutEffect(() => {
    if (!focused) return;
    let live = true;
    const fence = () => { if (!live || !isActive()) throw Error("CART_SCOPE_CHANGED"); };
    const client = createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    const disconnect = controller.connect(client);
    return () => { live = false; disconnect(); };
  }, [controller, binding, focused, revision, apiClient, isActive]);
  const active = () => focused && isActive();
  const setConfirm = (id: string | null) => { if (active()) controller.confirm(lease, id); };
  const onOpen = (item: DesignerCartItem) => { if (active() && controller.canOpen(lease, item)) openItem(item); };
  const remove = async (item: DesignerCartItem) => { if (active()) await controller.remove(lease, item); };
  // Keep the existing Retry control and its presentation. Its explicit action
  // now resumes the original removal when pending, otherwise it refreshes reads.
  const setAttempt: Dispatch<SetStateAction<number>> = () => { if (active()) void controller.retry(lease); };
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
