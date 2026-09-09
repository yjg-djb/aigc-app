import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { createStudioOverlays as copy } from "../../shared/messages/createStudioOverlays.zh-CN";
import { colors, radii, touchTargets, typography } from "../../shared/theme/tokens";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";

export const createAngles = ["front", "back", "left", "right"] as const;
export type CreateAngle = (typeof createAngles)[number];

export function CreateAngleRail({ open, selected, onToggle, onSelect }: {
  open: boolean; selected: CreateAngle; onToggle: () => void; onSelect: (angle: CreateAngle) => void;
}) {
  return <View onTouchStart={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()} style={styles.rail}>
    {open ? <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={copy.angleOptions}
      style={styles.optionsViewport} contentContainerStyle={styles.options}>
      {createAngles.map(angle => <Pressable key={angle} accessibilityRole="tab" accessibilityLabel={copy.angles[angle]}
        accessibilityState={{ selected: selected === angle }} onPress={() => onSelect(angle)}
        style={[styles.option, selected === angle && styles.selected]}>
        <Text style={[styles.label, selected === angle && styles.selectedLabel]}>{copy.angles[angle]}</Text>
      </Pressable>)}
    </ScrollView> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={open ? copy.closeAngles : copy.angleToggle(copy.angles[selected])}
      accessibilityState={{ expanded: open }} onPress={onToggle} style={styles.toggle}>
      <FigmaIcon name="canvas-angle" size={36} />
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  rail: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 1, minWidth: 0 },
  optionsViewport: { flexShrink: 1, minWidth: 0 },
  options: { flexDirection: "row", alignItems: "center", gap: 8 },
  option: { minWidth: 48, minHeight: touchTargets.minimum, paddingHorizontal: 8, paddingVertical: 8,
    borderRadius: radii.pill, borderWidth: 1, borderColor: colors.strongLine, backgroundColor: colors.surface,
    alignItems: "center", justifyContent: "center" },
  selected: { backgroundColor: colors.ink, borderColor: colors.ink },
  label: { ...typography.small, color: colors.secondaryInk },
  selectedLabel: { color: colors.inverse, fontWeight: "700" },
  toggle: { width: touchTargets.minimum, minHeight: touchTargets.minimum, flexShrink: 0,
    borderRadius: radii.pill, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center" },
});
