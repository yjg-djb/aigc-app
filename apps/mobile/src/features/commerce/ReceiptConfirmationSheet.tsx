import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { AppModal, SheetSurface } from "../../shared/ui/AppModal";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { consumerPages } from "../../shared/messages/consumerPages.ts";
import type { CommerceOrderFulfillment } from "../../shared/commerce/commerceTypes.ts";
import type { ReceiptConfirmationState } from "./useReceiptConfirmation.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

const copy = consumerPages.orders.receipt;

/** Same bottom-sheet confirmation pattern as SavedWorkActions; the order status comes from the following server re-read. */
export function ReceiptConfirmationSheet({ target, state, onConfirm, onClose }: {
  readonly target: CommerceOrderFulfillment | null;
  readonly state: ReceiptConfirmationState;
  readonly onConfirm: (fulfillmentId: string) => void;
  readonly onClose: () => void;
}) {
  const layout = resolveMobileLayoutPolicy(useWindowDimensions()), reduced = useReducedMotion();
  const mine = target !== null && state.status !== "idle" && state.fulfillmentId === target.id;
  const busy = mine && state.status === "confirming", failed = mine && state.status === "failed" ? state : null;
  return <AppModal transparent visible={target !== null} animationType={reduced ? "none" : "slide"} onRequestClose={() => { if (!busy) onClose(); }}>
    <View style={styles.root}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.dialogCancel} disabled={busy} style={styles.scrim} onPress={onClose} />
      <SheetSurface accessibilityViewIsModal style={[styles.sheet, { maxHeight: layout.compactSheetMaxHeight }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.heading}>{copy.dialogTitle}</Text>
          <Text style={styles.body}>{target?.storeName}</Text>
          <Text style={styles.body}>{copy.dialogBody}</Text>
          {failed ? <View accessibilityRole="alert" style={styles.failure}><Text style={styles.failureTitle}>{copy.failed}</Text><Text style={styles.small}>{failed.message}</Text>{failed.traceId ? <ProblemReference traceId={failed.traceId} style={styles.small} /> : null}</View> : null}
          {busy ? <View accessibilityLiveRegion="polite" style={styles.action}><ActivityIndicator color={colors.muted} /><Text style={styles.body}>{copy.busy}</Text></View>
            : <Pressable accessibilityRole="button" disabled={!target} onPress={() => { if (target) onConfirm(target.id); }}
              style={({ pressed }) => [styles.action, styles.primary, pressed && styles.primaryPressed]}>
              <Text style={styles.primaryText}>{failed ? copy.retry : copy.action}</Text>
            </Pressable>}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onClose}
            style={({ pressed }) => [styles.action, pressed && styles.pressed, busy && styles.disabled]}>
            <Text style={styles.body}>{copy.dialogCancel}</Text>
          </Pressable>
        </ScrollView>
      </SheetSurface>
    </View>
  </AppModal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { width: "100%", maxWidth: 600, alignSelf: "center", backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, overflow: "hidden" },
  content: { padding: spacing.md, gap: spacing.sm },
  heading: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.ink },
  small: { ...typography.small, color: colors.secondaryInk },
  failure: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, padding: spacing.sm, gap: spacing.xxs },
  failureTitle: { ...typography.label, color: colors.ink, fontWeight: "900" },
  action: { minHeight: touchTargets.minimum, padding: spacing.sm, gap: spacing.xs, alignItems: "center", justifyContent: "center", borderRadius: radii.sm },
  primary: { backgroundColor: colors.ink }, primaryPressed: { opacity: 0.62 },
  primaryText: { ...typography.label, color: colors.inverse, fontWeight: "900" },
  pressed: { backgroundColor: colors.softFill }, disabled: { opacity: 0.5 },
});
