import { Pressable, StyleSheet, Text, View } from "react-native";
import { studioProductCopy as copy } from "../../shared/messages/studioProducts.ts";
import { colors, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

export function StudioProductInformation({ title, storeName, price, loading, error, onRetry, children }: {
  title: string; storeName?: string; price?: string; loading?: boolean; error?: boolean | string;
  onRetry?: () => void; children?: React.ReactNode;
}) {
  return <View style={styles.footer}>
    <Text style={styles.title} numberOfLines={2}>{title}</Text>
    {storeName ? <Text style={styles.store} numberOfLines={1}>{storeName}</Text> : null}
    <View style={styles.priceRow}>
      <Text style={price && !error ? styles.price : styles.meta}>{error ? typeof error === "string" ? error : copy.priceFailed : price ?? (loading ? copy.loadingProduct : copy.pricePending)}</Text>
    </View>
    {error && onRetry ? <Pressable accessibilityRole="button" accessibilityLabel={copy.retryProduct} onPress={event => { event.stopPropagation(); onRetry(); }} style={styles.retry}><Text style={styles.meta}>{copy.retryPrice}</Text></Pressable> : null}
    {children}
  </View>;
}
const styles = StyleSheet.create({
  footer: { padding: spacing.sm, gap: spacing.xxs },
  title: { ...typography.label, color: colors.ink },
  store: { ...typography.small, color: colors.muted },
  priceRow: { paddingRight: touchTargets.minimum, paddingBottom: spacing.xs },
  price: { ...typography.heading, color: colors.ink }, meta: { ...typography.small, color: colors.muted },
  retry: { minHeight: touchTargets.minimum, marginRight: touchTargets.minimum, justifyContent: "center" },
});
