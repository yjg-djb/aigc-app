import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";

/** The market's loading / empty / failure card, shared by the recommended and following tabs. */
export function MarketStateCard({ title, body, action, meta, alert = false, busy = false, onAction }: {
  readonly title: string;
  readonly body: string;
  readonly action?: string;
  readonly meta?: string;
  readonly alert?: boolean;
  readonly busy?: boolean;
  readonly onAction?: () => void;
}) {
  return <View accessibilityLiveRegion={alert ? "assertive" : "polite"} accessibilityRole={alert ? "alert" : undefined} accessibilityState={{ busy }} style={styles.networkState}>
    <View style={styles.networkStateMark}>{busy ? <ActivityIndicator color={colors.inverse} /> : <OutlineIcon name="package" size={22} color={colors.inverse} />}</View>
    <Text style={styles.networkStateTitle}>{title}</Text><Text style={styles.networkStateBody}>{body}</Text>
    {meta ? <Text selectable style={styles.networkStateMeta}>{meta}</Text> : null}
    {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}><Text style={styles.retryButtonText}>{action}</Text></Pressable> : null}
  </View>;
}


const styles = StyleSheet.create({
  networkState: { minHeight:100,borderRadius:22,backgroundColor:colors.surface,alignItems:"center",justifyContent:"center",padding:16,marginTop:16,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,...shadows.card },
  networkStateMark: { width:50,height:50,borderRadius:17,backgroundColor:colors.ink,alignItems:"center",justifyContent:"center" },
  networkStateMarkText: { ...typography.utility,color:colors.inverse,fontWeight:"900",letterSpacing:0.8 },
  networkStateTitle: { ...typography.heading,color:colors.ink,textAlign:"center",marginTop:15 },
  networkStateBody: { ...typography.small,color:colors.muted,textAlign:"center",marginTop:6,maxWidth:280 },
  networkStateMeta: { ...typography.utility,color:colors.muted,textAlign:"center",marginTop:spacing.xs },
  retryButton: { minHeight:touchTargets.minimum,borderRadius:radii.pill,backgroundColor:colors.ink,paddingHorizontal:20,alignItems:"center",justifyContent:"center",marginTop:16 },
  retryButtonText: { ...typography.small,color:colors.inverse,fontWeight:"900" },
  pressed: { opacity:0.62 },
});
