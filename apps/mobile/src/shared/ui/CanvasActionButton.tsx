import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, touchTargets } from "../theme/tokens";
import { FigmaIcon, type FigmaIconName } from "./FigmaIcon";

// One visual circle, with a separate native touch target for every stage corner.
export function CanvasActionButton({ label, hint, icon, dark = false, disabled = false, expanded, onPress, children, badge }: {
  label: string; hint?: string; icon?: FigmaIconName; dark?: boolean; disabled?: boolean;
  expanded?: boolean; onPress: () => void; children?: ReactNode; badge?: ReactNode;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
    accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [styles.target, (pressed || disabled) && styles.dimmed]}>
    <View style={[styles.circle, dark && styles.dark]}>
      {icon ? <FigmaIcon name={icon} size={20} /> : children}
      {badge}
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  target: { width: touchTargets.minimum, height: touchTargets.minimum, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  circle: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  dark: { backgroundColor: colors.ink },
  dimmed: { opacity: 0.55 },
});
