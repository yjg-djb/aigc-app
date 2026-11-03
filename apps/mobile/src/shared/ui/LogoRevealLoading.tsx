import { useEffect, useState } from "react";
import { Animated, Easing, Image, StyleSheet, View } from "react-native";

import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { useReducedMotion } from "../accessibility/useReducedMotion.ts";

/** The standard IDO logo cut to its silhouette (scripts/make-logo-loading-assets.py). */
const logo = require("../../../assets/ido-logo-loading.png");
const ASPECT = 991 / 420;
const CYCLE = 2400;          // one reveal, a short hold, a fade, then again while loading
const REVEALED = 0.6;        // share of the cycle the reveal takes
// Ease-out for the reveal, sampled so only interpolate() is needed (keeps the native driver).
const STEPS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map(at => ({ at, value: 1 - (1 - at / REVEALED) ** 3 }));
// The leading edge is softened by two lighter copies running just ahead of the solid one.
const LAYERS = [{ lead: 0, opacity: 1 }, { lead: 8, opacity: 0.55 }, { lead: 16, opacity: 0.25 }] as const;

/** Home loading: the HD logo appears from left to right, from nothing to whole, on a loop. */
export function LogoRevealLoading({ label, width = 180 }: { readonly label: string; readonly width?: number }) {
  const reducedMotion = useReducedMotion(), active = useScreenActivity();
  const [progress] = useState(() => new Animated.Value(0));
  const still = reducedMotion || !active;
  useEffect(() => {
    if (still) return;
    progress.setValue(0);
    const loop = Animated.loop(Animated.timing(progress, { toValue: 1, duration: CYCLE, easing: Easing.linear, useNativeDriver: true, isInteraction: false }));
    loop.start();
    return () => loop.stop();
  }, [progress, still]);
  const height = width / ASPECT;
  const image = <Image accessible={false} source={logo} resizeMode="contain" style={{ width, height }} />;
  return <View accessible accessibilityLabel={label} accessibilityRole="progressbar" accessibilityState={{ busy: true }} testID="logo-reveal-loading" style={[styles.frame, { width, height }]}>
    {still ? image : <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress.interpolate({ inputRange: [0, 0.85, 1], outputRange: [1, 1, 0] }) }]}>
      {LAYERS.map(({ lead, opacity }) => {
        const shown = progress.interpolate({ inputRange: [...STEPS.map(step => step.at), 1], outputRange: [...STEPS.map(step => step.value * (width + lead) - width), lead], extrapolate: "clamp" });
        const back = progress.interpolate({ inputRange: [...STEPS.map(step => step.at), 1], outputRange: [...STEPS.map(step => width - step.value * (width + lead)), -lead], extrapolate: "clamp" });
        return <Animated.View key={lead} style={[styles.window, { width, height, opacity: lead ? progress.interpolate({ inputRange: [0, REVEALED - 0.02, REVEALED, 1], outputRange: [opacity, opacity, 0, 0] }) : 1, transform: [{ translateX: shown }] }]}>
          <Animated.View style={{ transform: [{ translateX: back }] }}>{image}</Animated.View>
        </Animated.View>;
      })}
    </Animated.View>}
  </View>;
}

const styles = StyleSheet.create({
  frame: { alignSelf: "center" },
  window: { position: "absolute", left: 0, top: 0, overflow: "hidden" },
});
