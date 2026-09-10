import { useEffect, useState, type ReactNode } from "react";
import { Animated, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { motion, spacing } from "../../shared/theme/tokens";

/** Only media scales. The composer, font sizes and native tap targets never scale. */
export function resolveCreatePreviewSize(width: number, height: number, availableHeight: number, composerHeight: number, editing: boolean) {
  const previewHeight = editing ? Math.min(height * 0.9, Math.max(0, availableHeight - composerHeight - spacing.md)) : height;
  return { height: previewHeight, width: width * previewHeight / height };
}

export function CreateCanvasPreview({ children, width, height, availableHeight, composerHeight, editing, style, label }: {
  children: ReactNode; width: number; height: number; availableHeight: number; composerHeight: number;
  editing: boolean; style: StyleProp<ViewStyle>; label: string;
}) {
  const reducedMotion = useReducedMotion();
  const target = resolveCreatePreviewSize(width, height, availableHeight, composerHeight, editing);
  const [animatedHeight] = useState(() => new Animated.Value(height));
  useEffect(() => {
    const animation = Animated.timing(animatedHeight, { toValue: target.height, duration: reducedMotion ? 0 : motion.standardNavigation, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [animatedHeight, reducedMotion, target.height]);
  return <Animated.View testID="create-hero" accessibilityLabel={label}
    style={[style, styles.preview, { height: animatedHeight, width: animatedHeight.interpolate({inputRange:[0,height],outputRange:[0,width]}) }]}>
    {children}
  </Animated.View>;
}
const styles = StyleSheet.create({ preview: { alignSelf: "center", flexShrink: 0 } });
