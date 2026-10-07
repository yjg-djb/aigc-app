import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { Dispatch, SetStateAction, ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createDesignerCartClient, type DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { confirmedProductCopy as copy } from "../../shared/messages/confirmedProduct.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { CartSwipeRow } from "./CartSwipeRow";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { cartCopy } from "../../shared/messages/cart";
import { createDesignerCartRemovalController } from "./designerCartRemovalController.ts";

export function DesignerCartPanel({ binding, onOpen: openItem, embedded = false, emptyContent }: { binding: string; onOpen: (item: DesignerCartItem) => void; embedded?: boolean; emptyContent?: ReactNode }) {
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
  // Explicit retry resumes the original removal when pending; otherwise it refreshes reads.
  const setAttempt: Dispatch<SetStateAction<number>> = () => { if (active()) void controller.retry(lease); };
  const content = <View style={[styles.content, embedded && styles.embedded]}>
    {busy ? <ActivityIndicator accessibilityLabel={copy.cartLoad} /> : null}
    {error ? <Text accessibilityRole="alert" style={styles.body}>{copy.cartError}</Text> : null}
    {!busy && !error && !items.length ? embedded ? emptyContent : <Text style={styles.body}>{copy.cartEmpty}</Text> : null}
    {embedded && items.length ? <View style={styles.sectionTitle}><Text style={styles.title}>{cartCopy.designs}</Text><Text style={styles.meta}>{cartCopy.separatePurchase}</Text></View> : null}
    {items.map(item => <CartSwipeRow key={item.id} title={item.productName} open={confirm === item.id} disabled={busy} onReveal={open => setConfirm(open ? item.id : null)}
      onRemove={() => void remove(item)}>
      {actions => <View style={styles.card}>
        <View style={styles.summary}><View style={styles.preview}><OutlineIcon name="draft" size={28} /></View><View style={styles.details}>
          <Pressable {...actions} accessibilityRole="button" accessibilityLabel={item.productName} disabled={busy} onPress={() => onOpen(item)} style={styles.titleTarget}>
            <Text style={styles.title}>{item.productName}</Text>
          </Pressable>
          <Text style={styles.meta}>{item.variantName ?? copy.standard} · {item.quantity} 件</Text>
        </View></View>
        <Action label={copy.cartQuote} disabled={busy} onPress={() => onOpen(item)} />
      </View>}
    </CartSwipeRow>)}
    {error || !embedded ? <Action label={copy.retry} disabled={busy} onPress={() => setAttempt(value => value + 1)} /> : null}
  </View>;
  return embedded ? content : <ScrollView>{content}</ScrollView>;
}
function Action({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled }} onPress={onPress}
    style={({ pressed }) => [styles.action, (pressed || disabled) && styles.dim]}><Text style={styles.body}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  content: { padding: spacing.md, gap: spacing.sm }, embedded: { padding: 0 },
  sectionTitle: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm, marginTop: spacing.xs },
  card: { padding: spacing.sm, gap: spacing.sm, backgroundColor: colors.surface },
  summary: { flexDirection: "row", gap: spacing.sm, alignItems: "center" }, preview: { width: 64, height: 72, backgroundColor: colors.softFill, borderRadius: radii.sm, alignItems: "center", justifyContent: "center" },
  details: { flex: 1, minWidth: 0 }, titleTarget: { minHeight: touchTargets.minimum, justifyContent: "center" },
  title: { ...typography.heading, color: colors.ink }, meta: { ...typography.small, color: colors.muted },
  body: { ...typography.body, color: colors.ink }, action: { minHeight: touchTargets.minimum, padding: spacing.sm, alignItems: "center", justifyContent: "center", borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine }, dim: { opacity: 0.5 },
});
