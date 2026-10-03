import { useEffect, useState } from "react";
import { Animated, Easing, Image, StyleSheet, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { motion, spacing } from "../../shared/theme/tokens";

const logo = require("../../../assets/ido-creation-logo.png");
export function DesignerLogoLoading({ label }: { label: string }) {
  const reducedMotion = useReducedMotion(), active = useScreenActivity();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reducedMotion || !active) return;
    progress.setValue(0);
    const animation = Animated.loop(Animated.timing(progress, {
      toValue: 1, duration: motion.designerLogoDraw, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [progress, reducedMotion, active]);
  return <View testID="designer-thinking" accessible accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityState={{ busy: true }} accessibilityLiveRegion="polite" style={styles.slot}>
    <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ opacity: reducedMotion || !active ? 1 : progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.65, 1, 0.65] }) }}>
      <Image accessible={false} source={logo} resizeMode="contain" style={styles.logo} />
    </Animated.View>
  </View>;
}
const styles = StyleSheet.create({
  slot: { marginHorizontal: spacing.xs, flexShrink: 0 },
  logo: { width: 32, height: 32, borderRadius: 6 },
});
