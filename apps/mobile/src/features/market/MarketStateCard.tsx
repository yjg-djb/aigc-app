import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";

/** The market's loading / empty / failure card, shared by the recommended, following and crowdfunding tabs. */
export function MarketStateCard({ title, body = "", action, meta, alert = false, busy = false, onAction }: {
  readonly title: string;
  readonly body?: string;
  readonly action?: string;
  readonly meta?: string;
  readonly alert?: boolean;
  readonly busy?: boolean;
  readonly onAction?: () => void;
}) {
  return <View accessibilityLiveRegion={alert ? "assertive" : "polite"} accessibilityRole={alert ? "alert" : undefined} accessibilityState={{ busy }} style={styles.networkState}>
    <View style={[styles.networkStateMark, busy && styles.networkStateMarkBusy]}>{busy ? <ActivityIndicator color={colors.inverse} /> : <OutlineIcon name="package" size={22} color={colors.ink} />}</View>
    <Text style={styles.networkStateTitle}>{title}</Text>
    {body ? <Text style={styles.networkStateBody}>{body}</Text> : null}
    {meta ? <Text selectable style={styles.networkStateMeta}>{meta}</Text> : null}
    {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}><Text style={styles.retryButtonText}>{action}</Text></Pressable> : null}
  </View>;
}


const styles = StyleSheet.create({
  networkState: { minHeight: 100, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg, paddingVertical: spacing.xl, marginTop: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  networkStateMark: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center" },
  networkStateMarkBusy: { backgroundColor: colors.ink },
  networkStateTitle: { ...typography.heading, color: colors.ink, textAlign: "center", marginTop: spacing.sm },
  networkStateBody: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: spacing.xxs, maxWidth: 280 },
  networkStateMeta: { ...typography.utility, color: colors.muted, textAlign: "center", marginTop: spacing.xs },
  retryButton: { minHeight: 38, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.lg, alignItems: "center", justifyContent: "center", marginTop: spacing.md },
  retryButtonText: { ...typography.small, color: colors.inverse, fontWeight: "700" },
  pressed: { opacity: 0.62 },
});
