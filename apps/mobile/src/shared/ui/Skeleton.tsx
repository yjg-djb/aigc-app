import { useEffect, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "../accessibility/useReducedMotion.ts";
import { colors, radii, spacing } from "../theme/tokens.ts";

/** Loading plan (user-approved 2026-11-09): a first read shows the shape of what is coming, in place, instead of a
 * page-wide spinner, so nothing jumps when the content lands. One native-driven pulse per skeleton (static with
 * reduced motion); screen readers hear `label` as a busy progress element. */
export function Skeleton({ label, children, style }: { readonly label: string; readonly children: ReactNode; readonly style?: StyleProp<ViewStyle> }) {
  const reducedMotion = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reducedMotion) { pulse.setValue(1); return; }
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 0.55, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [pulse, reducedMotion]);
  return <Animated.View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }}
    collapsable={false} style={[style, { opacity: pulse }]}>{children}</Animated.View>;
}

/** A grey placeholder block. */
export function Bone({ width = "100%", height = 12, radius = radii.xs, style }: {
  readonly width?: DimensionValue; readonly height?: DimensionValue; readonly radius?: number; readonly style?: StyleProp<ViewStyle>;
}) {
  return <View style={[{ width, height, borderRadius: radius, backgroundColor: colors.softFill }, style]} />;
}

/** Rows with a leading avatar or thumbnail: comments, notifications, messages, history rows. */
export function RowsSkeleton({ label, count = 3, avatar = 36, style }: { readonly label: string; readonly count?: number; readonly avatar?: number; readonly style?: StyleProp<ViewStyle> }) {
  return <Skeleton label={label} style={style}>
    {Array.from({ length: count }, (_, index) => <View key={index} style={styles.row}>
      <Bone width={avatar} height={avatar} radius={avatar / 2} />
      <View style={styles.rowText}><Bone width="38%" height={12} /><Bone width="86%" height={12} /><Bone width="24%" height={10} /></View>
    </View>)}
  </Skeleton>;
}

/** A two-column grid of product or work cards. */
export function CardsSkeleton({ label, count = 4, imageHeight = 150, style }: { readonly label: string; readonly count?: number; readonly imageHeight?: number; readonly style?: StyleProp<ViewStyle> }) {
  return <Skeleton label={label} style={[styles.cards, style]}>
    {Array.from({ length: count }, (_, index) => <View key={index} style={styles.card}>
      <Bone height={imageHeight} radius={radii.md} />
      <Bone width="70%" height={12} /><Bone width="40%" height={12} />
    </View>)}
  </Skeleton>;
}

/** Order-like cards: a header line, an item row with a thumbnail, and a total. */
export function OrdersSkeleton({ label, count = 3, style }: { readonly label: string; readonly count?: number; readonly style?: StyleProp<ViewStyle> }) {
  return <Skeleton label={label} style={style}>
    {Array.from({ length: count }, (_, index) => <View key={index} style={styles.order}>
      <View style={styles.orderHead}><Bone width="34%" height={12} /><Bone width="18%" height={12} /></View>
      <View style={styles.row}><Bone width={64} height={64} radius={radii.sm} />
        <View style={styles.rowText}><Bone width="70%" height={12} /><Bone width="40%" height={10} /></View></View>
      <Bone width="30%" height={12} style={styles.orderTotal} />
    </View>)}
  </Skeleton>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, paddingVertical: spacing.sm },
  rowText: { flex: 1, gap: spacing.xs },
  cards: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: spacing.md },
  card: { width: "48.5%", gap: spacing.xs },
  order: { backgroundColor: colors.surface, borderRadius: radii.md, padding: spacing.md, marginBottom: spacing.sm, gap: spacing.xs },
  orderHead: { flexDirection: "row", justifyContent: "space-between" },
  orderTotal: { alignSelf: "flex-end" },
});
