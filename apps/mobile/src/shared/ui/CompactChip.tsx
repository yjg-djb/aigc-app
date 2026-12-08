import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing, touchTargets, typography } from "../theme/tokens";

/** A compact selection surface inside a full-size, non-overlapping touch target. */
export function CompactChip({ label, selected = false, muted = false, onPress, role = "button" }: {
  label: string; selected?: boolean; muted?: boolean; onPress: () => void; role?: "button" | "radio" | "tab";
}) {
  return <Pressable accessibilityRole={role} accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.target, pressed && styles.pressed]}>
    <View style={[styles.surface, muted && !selected && styles.mutedSurface, selected && styles.selected]}>
      <Text style={[styles.label, muted && !selected && styles.mutedLabel, selected && styles.selectedLabel]}>{label}</Text>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  target: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, maxWidth: "100%", justifyContent: "center", paddingVertical: spacing.xxs },
  surface: { borderRadius: radii.sm, paddingHorizontal: 12, paddingVertical: 5, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  mutedSurface: { backgroundColor: colors.softFill, borderColor: colors.line, opacity: 0.68 },
  selected: { backgroundColor: colors.ink, borderColor: colors.ink },
  label: { ...typography.small, color: colors.secondaryInk, fontWeight: "700", textAlign: "center" },
  mutedLabel: { color: colors.muted },
  selectedLabel: { color: colors.inverse },
  pressed: { opacity: 0.68 },
});
