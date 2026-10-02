import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { AppModal, SheetSurface } from "../../shared/ui/AppModal";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { savedWorkCopy as copy } from "../../shared/messages/savedWork.ts";
import type { useSavedWorkRemoval } from "./useSavedWorkRemoval.ts";

export function SavedWorkActions({ removal, active }: { removal: ReturnType<typeof useSavedWorkRemoval>; active: boolean }) {
  const layout = resolveMobileLayoutPolicy(useWindowDimensions()), reduced = useReducedMotion();
  const { target, busy } = removal, menu = target?.phase === "menu", unknown = target?.phase === "unknown";
  const disabled = busy || !removal.canRemove;
  return <AppModal transparent visible={active && !!target} animationType={reduced ? "none" : "slide"} onRequestClose={removal.close}>
    <View style={styles.root}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.cancel} disabled={busy} style={styles.scrim} onPress={removal.close} />
      <SheetSurface accessibilityViewIsModal style={[styles.sheet, { maxHeight: layout.compactSheetMaxHeight }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.heading}>{menu ? copy.manage : copy.confirmTitle}</Text>
          <Text style={styles.body}>{target?.title}</Text>
          {!menu ? <Text accessibilityLiveRegion="polite" style={styles.body}>{unknown ? copy.unknown : copy.consequence}</Text> : null}
          {busy ? <View accessibilityLiveRegion="polite" style={styles.action}><ActivityIndicator color={colors.muted} /><Text style={styles.body}>{copy.deleting}</Text></View>
            : <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
              onPress={menu ? removal.ask : () => { void removal.remove(); }}
              style={({ pressed }) => [styles.action, styles.destructive, pressed && styles.destructivePressed, disabled && styles.disabled]}>
              <Text style={styles.danger}>{menu ? copy.remove : unknown ? copy.retry : copy.confirm}</Text>
            </Pressable>}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={removal.close}
            style={({ pressed }) => [styles.action, pressed && styles.pressed, busy && styles.disabled]}>
            <Text style={styles.body}>{unknown ? copy.refresh : copy.cancel}</Text>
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
  danger: { ...typography.body, color: colors.rose },
  action: { minHeight: touchTargets.minimum, padding: spacing.sm, gap: spacing.xs, alignItems: "center", justifyContent: "center", borderRadius: radii.sm },
  destructive: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  destructivePressed: { borderColor: colors.ink }, pressed: { backgroundColor: colors.softFill }, disabled: { opacity: 0.5 },
});
