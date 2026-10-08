import { useEffect, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "../accessibility/useReducedMotion";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus";
import { colors, motion, radii, spacing, touchTargets, typography } from "../theme/tokens";

/** Indeterminate feedback only: server state, never animation, ends generation. */
export function CanvasProgress({ active, label, notice, cancel }: { active: boolean; label: string; notice?: string; cancel?: { label: string; disabled: boolean; onPress: () => void } }) {
  const focused = useScreenActivity(), reduced = useReducedMotion();
  const [sweep] = useState(() => new Animated.Value(0));
  const [width, setWidth] = useState(0);
  useEffect(() => {
    sweep.setValue(0);
    if (!active || !focused || reduced) return;
    const animation = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: motion.generationSweep,
      easing: Easing.linear, useNativeDriver: true, isInteraction: false }));
    animation.start(); return () => animation.stop();
  }, [active, focused, reduced, sweep]);
  if (!active || !focused) return null;
  return <View pointerEvents="box-none" style={styles.position}>
    <View testID="canvas-progress" style={styles.panel}>
      <View accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }} style={styles.feedback}>
        {notice ? <Text accessibilityLiveRegion="polite" style={styles.label}>{notice}</Text> : null}
      <Text style={styles.label}>{label}</Text>
      <View accessible={false} style={styles.track} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
        <Animated.View style={[styles.segment, { width: width * 0.3,
          transform: [{ translateX: reduced ? width * 0.35 : sweep.interpolate({ inputRange: [0, 1], outputRange: [-width * 0.3, width] }) }] }]} />
      </View>
      </View>
      {cancel ? <Pressable accessibilityRole="button" disabled={cancel.disabled} onPress={cancel.onPress} style={styles.cancel}><Text style={styles.label}>{cancel.label}</Text></Pressable> : null}
    </View>
  </View>;
}
const styles = StyleSheet.create({
  position: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  panel: { width: "72%", maxWidth: 320, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.glass, gap: spacing.sm },
  feedback: { gap: spacing.sm },
  cancel: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  label: { ...typography.small, color: colors.ink, textAlign: "center" },
  track: { height: spacing.xxs, borderRadius: radii.pill, overflow: "hidden", backgroundColor: colors.subduedFill },
  segment: { height: "100%", borderRadius: radii.pill, backgroundColor: colors.ink },
});
