import type { PropsWithChildren } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "../theme/tokens";

export function SectionTitle({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
    </View>
  );
}

export function PrimaryButton({ label, onPress, accessibilityHint }: { label: string; onPress: () => void; accessibilityHint?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
    >
      <Text style={styles.primaryButtonText}>{label}</Text>
      <Text aria-hidden style={styles.primaryButtonArrow}>↗</Text>
    </Pressable>
  );
}

export function QuietButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.quietButton, pressed && styles.pressed]}>
      <Text style={styles.quietButtonText}>{label}</Text>
    </Pressable>
  );
}

export function Surface({ children }: PropsWithChildren) {
  return <View style={styles.surface}>{children}</View>;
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
  sectionTitle: { marginTop: spacing.xl, marginBottom: spacing.md },
  eyebrow: { ...typography.label, color: colors.muted, marginBottom: spacing.xs },
  heading: { ...typography.heading, color: colors.ink },
  primaryButton: {
    minHeight: 52,
    backgroundColor: colors.ink,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  primaryButtonText: { ...typography.body, color: colors.inverse, fontWeight: "700" },
  primaryButtonArrow: { color: colors.inverse, fontSize: 22 },
  quietButton: {
    minHeight: 48,
    backgroundColor: colors.softFill,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  quietButtonText: { ...typography.body, color: colors.ink, fontWeight: "700" },
  pressed: { opacity: 0.72 },
  surface: { backgroundColor: colors.surface, borderRadius: radii.md, padding: spacing.md },
  metaRow: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  metaLabel: { ...typography.body, color: colors.muted },
  metaValue: { ...typography.body, color: colors.ink, fontWeight: "600", flexShrink: 1, textAlign: "right" },
});
