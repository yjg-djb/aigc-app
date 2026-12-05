import { useMemo } from "react";
import { Animated, Image, StyleSheet, Text, View } from "react-native";

import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN.ts";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import type { AddToCartOverlayState } from "./useAddToCartFeedback.ts";

const FLY_SIZE = 52;
const FLY_HALF = FLY_SIZE / 2;
const ARC_SAMPLES = 16;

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

export function AddToCartFeedbackOverlay({ state }: { readonly state: AddToCartOverlayState }) {
  const { flight, flightProgress, toastVisible, toastProgress } = state;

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
        inputRange: [0, 0.08, 0.86, 1],
        outputRange: [0, 1, 1, 0],
      }),
      transform: [
        { translateX: flightProgress.interpolate({ inputRange, outputRange: xs }) },
        { translateY: flightProgress.interpolate({ inputRange, outputRange: ys }) },
        { scale: flightProgress.interpolate({ inputRange: [0, 0.14, 0.6, 1], outputRange: [0.84, 1.06, 0.72, 0.28] }) },
        { rotate: flightProgress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-18deg"] }) },
      ],
    };
  }, [flight, flightProgress]);

  const toastStyle = useMemo(() => ({
    opacity: toastProgress,
    transform: [
      { translateY: toastProgress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
      { scale: toastProgress.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
    ],
  }), [toastProgress]);

  if (!flight && !toastVisible) return null;

  return (
    <View pointerEvents="none" style={styles.layer}>
      {flight && arcStyle ? (
        <Animated.View
          key={flight.id}
          testID="add-cart-fly-badge"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={[styles.flyBadge, arcStyle]}
        >
          {flight.imageUrl ? (
            <Image accessible={false} source={{ uri: flight.imageUrl }} resizeMode="cover" style={styles.flyImage} />
          ) : (
            <View style={styles.flyFallback}>
              <OutlineIcon name="package" size={22} color={colors.inverse} />
            </View>
          )}
        </Animated.View>
      ) : null}
      {toastVisible ? (
        <Animated.View
          testID="add-cart-toast"
          accessibilityLiveRegion="polite"
          style={[styles.toastWrap, toastStyle]}
        >
          <View style={styles.toastPill}>
            <View accessible={false} style={styles.toastCheck}>
              <AppIcon name="check" size={11} color={colors.inverse} />
            </View>
            <Text style={styles.toastText}>{copy.added}</Text>
          </View>
        </Animated.View>
      ) : null}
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
    borderRadius: 13,
    backgroundColor: colors.softFill,
    borderWidth: 2.5,
    borderColor: colors.surface,
    overflow: "hidden",
    shadowColor: "#0F172A",
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  flyImage: { width: "100%", height: "100%" },
  flyFallback: {
    flex: 1,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  toastWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 84,
    alignItems: "center",
  },
  toastPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: 15,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: "rgba(17, 17, 17, 0.9)",
    shadowColor: "#000000",
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  toastCheck: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.success,
    alignItems: "center",
    justifyContent: "center",
  },
  toastText: {
    ...typography.small,
    color: colors.inverse,
    fontWeight: "700",
  },
});
