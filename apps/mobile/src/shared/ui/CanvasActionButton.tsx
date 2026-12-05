import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { colors, touchTargets } from "../theme/tokens";
import { OutlineIcon, type OutlineIconName } from "./OutlineIcon";

// Bare corner glyphs keep their native touch target; the product thumbnail retains its frame.
export function CanvasActionButton({ label, hint, icon, disabled = false, busy = false, quiet = false, expanded, onPress, children, badge }: {
  label: string; hint?: string; icon?: OutlineIconName; disabled?: boolean;
  busy?: boolean; quiet?: boolean;
  expanded?: boolean; onPress: () => void; children?: ReactNode; badge?: ReactNode;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
    accessibilityState={{ disabled: disabled || busy, busy, ...(expanded === undefined ? {} : { expanded }) }} disabled={disabled || busy}
    onPress={onPress} style={({ pressed }) => [styles.target, (pressed || disabled) && styles.dimmed]}>
    <View style={[styles.visual, !icon && styles.thumbnail, quiet && styles.quiet]}>
      {busy ? <ActivityIndicator testID="canvas-generation-spinner" color={colors.ink} size="small" /> : icon ? <OutlineIcon name={icon} /> : children}
      {badge}
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  target: { width: touchTargets.minimum, height: touchTargets.minimum, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  visual: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  thumbnail: { borderRadius: 18, backgroundColor: colors.surface },
  quiet: { opacity: 0.35 },
  dimmed: { opacity: 0.55 },
});
