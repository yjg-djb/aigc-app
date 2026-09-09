import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, touchTargets } from "../theme/tokens";
import { OutlineIcon, type OutlineIconName } from "./OutlineIcon";

// Bare corner glyphs keep their native touch target; the product thumbnail retains its frame.
export function CanvasActionButton({ label, hint, icon, disabled = false, expanded, onPress, children, badge }: {
  label: string; hint?: string; icon?: OutlineIconName; disabled?: boolean;
  expanded?: boolean; onPress: () => void; children?: ReactNode; badge?: ReactNode;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
    accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [styles.target, (pressed || disabled) && styles.dimmed]}>
    <View style={[styles.visual, !icon && styles.thumbnail]}>
      {icon ? <OutlineIcon name={icon} /> : children}
      {badge}
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  target: { width: touchTargets.minimum, height: touchTargets.minimum, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  visual: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  thumbnail: { borderRadius: 18, backgroundColor: colors.surface },
  dimmed: { opacity: 0.55 },
});
