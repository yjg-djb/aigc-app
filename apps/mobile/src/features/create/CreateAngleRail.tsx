import { useEffect, useState } from "react";
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { createStudioOverlays as copy } from "../../shared/messages/createStudioOverlays.zh-CN";
import { colors, motion, radii, touchTargets, typography } from "../../shared/theme/tokens";
import { CanvasActionButton } from "../../shared/ui/CanvasActionButton";

export const createAngles = ["front", "back", "left", "right"] as const;
export type CreateAngle = (typeof createAngles)[number];

export function CreateAngleRail({ open, selected, onToggle, onSelect }: {
  open: boolean; selected: CreateAngle; onToggle: () => void; onSelect: (angle: CreateAngle) => void;
}) {
  const [progress] = useState(() => new Animated.Value(0));
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: open ? 1 : 0, duration: reducedMotion ? 0 : motion.quickFeedback, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [open, progress, reducedMotion]);
  return <View onTouchStart={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()} style={styles.rail}>
    {open ? <Animated.View style={[styles.reveal, { opacity: progress, transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-16, 0] }) }] }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={copy.angleOptions}
      style={styles.optionsViewport} contentContainerStyle={styles.options}>
      {createAngles.map(angle => <Pressable key={angle} accessibilityRole="tab" accessibilityLabel={copy.angles[angle]}
        accessibilityState={{ selected: selected === angle }} onPress={() => onSelect(angle)}
        style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
        <View style={[styles.chip, selected === angle && styles.selected]}><Text style={[styles.label, selected === angle && styles.selectedLabel]}>{copy.angles[angle]}</Text></View>
      </Pressable>)}
    </ScrollView></Animated.View> : null}
    <CanvasActionButton label={open ? copy.closeAngles : copy.angleToggle(copy.angles[selected])}
      expanded={open} onPress={onToggle} icon="eye" />
  </View>;
}

const styles = StyleSheet.create({
  rail: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0 },
  reveal: { flexShrink: 1, maxWidth: touchTargets.minimum * 4 },
  optionsViewport: { flexShrink: 1, minWidth: 0 },
  options: { flexDirection: "row", alignItems: "center" },
  option: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum,
    alignItems: "center", justifyContent: "center" },
  chip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: radii.xs, backgroundColor: colors.glass },
  selected: { backgroundColor: colors.ink, borderColor: colors.ink },
  label: { ...typography.caption, color: colors.secondaryInk },
  selectedLabel: { color: colors.inverse, fontWeight: "700" },
  pressed: { opacity: 0.68 },
});
