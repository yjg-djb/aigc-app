import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { marketMessages as copy } from "./marketMessages.ts";

/** A failed background check leaves the last successful list available. */
export function MarketRefreshNotice({ visible, busy = false, onRetry }: { readonly visible: boolean; readonly busy?: boolean; readonly onRetry: () => void }) {
  if (!visible) return null;
  return <View accessibilityLiveRegion="polite" style={styles.row}>
    <Text style={styles.copy}>{copy.refreshFailed}</Text>
    <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ disabled: busy, busy }} onPress={onRetry} style={styles.retry}>
      <Text style={styles.copy}>{copy.retry}</Text>
    </Pressable>
  </View>;
}
const styles = StyleSheet.create({ row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.xs },
  copy: { ...typography.small, color: colors.muted }, retry: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.sm } });
