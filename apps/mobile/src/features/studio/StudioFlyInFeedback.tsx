import { useMemo } from "react";
import { Animated, Image, StyleSheet, View } from "react-native";

import { colors } from "../../shared/theme/tokens.ts";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import type { StudioFlyOverlayState } from "./useStudioFlyIn.ts";

const FLY_SIZE = 42;
const FLY_HALF = FLY_SIZE / 2;
const ARC_SAMPLES = 12;

function sampleBezierArc(
  startX: number,
  startY: number,
  ctrlX: number,
  ctrlY: number,
  endX: number,
  endY: number,
): { readonly inputRange: number[]; readonly xs: number[]; readonly ys: number[] } {
  const inputRange: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= ARC_SAMPLES; i++) {
    const t = i / ARC_SAMPLES;
    const inv = 1 - t;
    inputRange.push(t);
    xs.push(inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX - FLY_HALF);
    ys.push(inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY - FLY_HALF);
  }
  return { inputRange, xs, ys };
}

export function StudioFlyInFeedback({ state }: { readonly state: StudioFlyOverlayState }) {
  const { flight, flightProgress } = state;

  const arcStyle = useMemo(() => {
    if (!flight) return null;
    const { inputRange, xs, ys } = sampleBezierArc(
      flight.startX,
      flight.startY,
      flight.ctrlX,
      flight.ctrlY,
      flight.endX,
      flight.endY,
    );
    return {
      opacity: flightProgress.interpolate({
        inputRange: [0, 0.08, 0.84, 1],
        outputRange: [0, 1, 1, 0],
      }),
      transform: [
        { translateX: flightProgress.interpolate({ inputRange, outputRange: xs }) },
        { translateY: flightProgress.interpolate({ inputRange, outputRange: ys }) },
        { scale: flightProgress.interpolate({ inputRange: [0, 0.14, 0.62, 1], outputRange: [0.88, 1.04, 0.72, 0.32] }) },
        { rotate: flightProgress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-10deg"] }) },
      ],
    };
  }, [flight, flightProgress]);

  if (!flight || !arcStyle) return null;

  return (
    <View pointerEvents="none" style={styles.layer}>
      <Animated.View
        key={flight.id}
        testID="studio-fly-badge"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={[styles.flyBadge, arcStyle]}
      >
        {flight.imageSource ? (
          <Image accessible={false} source={flight.imageSource} resizeMode="cover" style={styles.flyImage} />
        ) : (
          <View style={styles.flyFallback}>
            <OutlineIcon name="package" size={18} color={colors.inverse} />
          </View>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, zIndex: 40 },
  flyBadge: {
    position: "absolute",
    left: 0,
    top: 0,
    width: FLY_SIZE,
    height: FLY_SIZE,
    borderRadius: 12,
    backgroundColor: colors.softFill,
    borderWidth: 2,
    borderColor: colors.surface,
    overflow: "hidden",
    shadowColor: "#0F172A",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 8,
  },
  flyImage: { width: "100%", height: "100%" },
  flyFallback: {
    flex: 1,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
});
