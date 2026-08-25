import type { PropsWithChildren, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, shadows, spacing, touchTargets, typography } from "../theme/tokens";

export function SoftCard({ children, style }: PropsWithChildren<{ style?: object }>) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function RoundButton({ label, onPress, dark = false, children }: { label: string; onPress?: () => void; dark?: boolean; children?: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={touchTargets.compactIconHitSlop}
      onPress={onPress}
      style={({ pressed }) => [styles.roundButton, dark && styles.roundButtonDark, pressed && styles.pressed]}
    >
      {typeof children === "string" || typeof children === "number"
        ? <Text style={[styles.roundButtonLabel, dark && styles.roundButtonLabelDark]}>{children}</Text>
        : children ?? <Text style={[styles.roundButtonLabel, dark && styles.roundButtonLabelDark]}>{label}</Text>}
    </Pressable>
  );
}

export function SectionHeading({ title, action }: { title: string; action?: string }) {
  return (
    <View style={styles.sectionHeading}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
      {action ? <Text style={styles.sectionAction}>{action}</Text> : null}
    </View>
  );
}

export function SearchGlyph({ color = colors.muted }: { color?: string }) {
  return (
    <View style={styles.searchGlyph}>
      <View style={[styles.searchCircle, { borderColor: color }]} />
      <View style={[styles.searchHandle, { backgroundColor: color }]} />
    </View>
  );
}

export function Surface({ children }: PropsWithChildren) {
  return <SoftCard>{children}</SoftCard>;
}

export function SectionTitle({ eyebrow, title }: { eyebrow?: string; title: string }) {
  return (
    <View style={styles.legacySectionTitle}>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
    </View>
  );
}

export function ReservedAction({ label, state }: { label: string; state: string }) {
  return (
    <View style={styles.reservedAction}>
      <Text style={styles.reservedLabel}>{label}</Text>
      <Text style={styles.reservedState}>{state}</Text>
    </View>
  );
}

export function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{label}</Text>
      <Text style={styles.metaValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    ...shadows.card,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  roundButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.92)",
    alignItems: "center",
    justifyContent: "center",
  },
  roundButtonDark: { backgroundColor: "rgba(17,17,17,0.82)" },
  roundButtonLabel: { color: colors.ink, fontSize: 16, lineHeight: 20, fontWeight: "700" },
  roundButtonLabelDark: { color: colors.inverse },
  pressed: { opacity: 0.62 },
  sectionHeading: { minHeight: 28, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sectionTitle: { ...typography.heading, color: colors.ink },
  sectionAction: { ...typography.label, color: colors.muted, backgroundColor: colors.softFill, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  searchGlyph: { width: 18, height: 18 },
  searchCircle: { width: 11, height: 11, borderRadius: 6, borderWidth: 1.5 },
  searchHandle: { position: "absolute", left: 10, top: 10, width: 7, height: 1.5, transform: [{ rotate: "45deg" }] },
  legacySectionTitle: { marginTop: spacing.xl, marginBottom: spacing.md },
  eyebrow: { ...typography.label, color: colors.muted, marginBottom: 2 },
  reservedAction: { minHeight: 54, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  reservedLabel: { ...typography.body, color: colors.secondaryInk, fontWeight: "700", flexShrink: 1 },
  reservedState: { ...typography.small, color: colors.muted, flexShrink: 1, textAlign: "right" },
  metaRow: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  metaLabel: { ...typography.body, color: colors.muted },
  metaValue: { ...typography.body, color: colors.ink, fontWeight: "600", flexShrink: 1, textAlign: "right" },
});
