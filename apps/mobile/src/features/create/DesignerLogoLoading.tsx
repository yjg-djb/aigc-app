import { useEffect, useState } from "react";
import { Animated, Easing, Image, StyleSheet, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { motion, spacing } from "../../shared/theme/tokens";

const frames = 40, width = 32, height = 20;
const strip = require("../../../assets/ido-logo-draw-strip.png");
// Step across pre-rendered contours of public/brand/ido-app-icon.svg. Native
// translation keeps drawing off the JS thread, without another native SDK.
const inputRange = [0], outputRange = [0];
for (let frame = 1; frame < frames; frame++) {
  inputRange.push(frame / frames - .00001, frame / frames);
  outputRange.push(-(frame - 1) * width, -frame * width);
}
inputRange.push(1); outputRange.push(-(frames - 1) * width);

export function DesignerLogoLoading({ label }: { label: string }) {
  const reducedMotion = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reducedMotion) return;
    progress.setValue(0);
    const animation = Animated.loop(Animated.timing(progress, {
      toValue: 1, duration: motion.designerLogoDraw, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [progress, reducedMotion]);
  return <View testID="designer-thinking" accessible accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityState={{ busy: true }} accessibilityLiveRegion="polite" style={styles.slot}>
    <View style={styles.clip} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={{ transform: [{ translateX: reducedMotion ? -(frames - 1) * width : progress.interpolate({ inputRange, outputRange }) }] }}>
        <Image accessible={false} source={strip} resizeMode="stretch" style={styles.strip} />
      </Animated.View>
    </View>
  </View>;
}
const styles = StyleSheet.create({
  slot: { marginHorizontal: spacing.xs, flexShrink: 0 },
  clip: { width, height, overflow: "hidden", borderRadius: 3 },
  strip: { width: width * frames, height },
});
