import { useEffect, useState } from "react";
import { Text, StyleSheet } from "react-native";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { canvasExperienceCopy as copy } from "../../shared/messages/canvasExperience";
import { colors, motion, spacing, typography } from "../../shared/theme/tokens";

export function ThinkingText() {
  const [dots, setDots] = useState(1);
  const focused = useScreenActivity(), reduced = useReducedMotion();
  useEffect(() => {
    if (!focused || reduced) return;
    const timer = setInterval(() => setDots(value => value % 6 + 1), motion.thinkingDots);
    return () => clearInterval(timer);
  }, [focused, reduced]);
  return <Text testID="creation-thinking" accessibilityLabel={copy.thinking} style={styles.text}>
    {copy.thinking}<Text accessible={false}>{".".repeat(reduced ? 6 : dots)}<Text style={styles.hidden}>{".".repeat(reduced ? 0 : 6 - dots)}</Text></Text>
  </Text>;
}
const styles = StyleSheet.create({ text: { ...typography.small, color: colors.muted, paddingVertical: spacing.xs }, hidden: { color: "transparent" } });
