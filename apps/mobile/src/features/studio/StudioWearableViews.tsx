import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { WearableDetail, WearableView } from "../../shared/ai/agentClient/wearable.ts";
import { studioWearableCopy as copy } from "../../shared/messages/studioWearable.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";

/** The view is available only after the parent has bound these choices to a real result. */
export function StudioWearableViews({ details, selected, disabled, onSelect }: {
  readonly details: readonly WearableDetail[]; readonly selected: WearableView; readonly disabled: boolean;
  readonly onSelect: (view: WearableView) => void;
}) {
  if (!details.length) return null;
  const choices: readonly WearableView[] = ["overall", ...details];
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={copy.group}>
    <View accessibilityRole="tablist" style={styles.row}>
      {choices.map(view => <Pressable key={view} accessibilityRole="tab" accessibilityLabel={copy[view]}
        accessibilityState={{ selected: selected === view, disabled }} disabled={disabled} onPress={() => onSelect(view)}
        style={[styles.choice, selected === view && styles.selected]}>
        <Text style={[styles.label, selected === view && styles.selectedLabel]}>{copy[view]}</Text>
      </Pressable>)}
    </View>
  </ScrollView>;
}
const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: spacing.xs, paddingHorizontal: spacing.xs },
  choice: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, justifyContent: "center", alignItems: "center",
    borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  selected: { backgroundColor: colors.ink, borderColor: colors.ink },
  label: { ...typography.small, color: colors.ink }, selectedLabel: { color: colors.inverse },
});
