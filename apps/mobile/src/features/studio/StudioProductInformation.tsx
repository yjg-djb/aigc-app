import { Pressable, StyleSheet, Text, View } from "react-native";
import { studioProductCopy as copy } from "../../shared/messages/studioProducts.ts";
import { colors, touchTargets, typography } from "../../shared/theme/tokens.ts";

export function StudioProductInformation({ title, price, loading, error, onRetry, children }: {
  title: string; storeName?: string; price?: string; loading?: boolean; error?: boolean | string;
  onRetry?: () => void; children?: React.ReactNode;
}) {
  return <View style={styles.footer}>
    <Text style={styles.title} numberOfLines={1}>{title}</Text>
    <View style={styles.priceRow}>
      <Text numberOfLines={1} style={price && !error ? styles.price : styles.meta}>{error ? typeof error === "string" ? error : copy.priceFailed : price ?? (loading ? copy.loadingProduct : copy.pricePending)}</Text>
    </View>
    {error && onRetry ? <Pressable accessibilityRole="button" accessibilityLabel={copy.retryProduct} onPress={event => { event.stopPropagation(); onRetry(); }} style={styles.retry}><Text style={styles.meta}>{copy.retryPrice}</Text></Pressable> : null}
    {children}
  </View>;
}
const styles = StyleSheet.create({
  footer: { paddingHorizontal: 9, paddingTop: 7, paddingBottom: 8, gap: 5 },
  title: { ...typography.label, fontSize: 13, lineHeight: 18, fontWeight: "700", color: colors.ink },
  priceRow: { paddingRight: 36, minHeight: 22, justifyContent: "center" },
  price: { ...typography.heading, fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.ink },
  meta: { ...typography.caption, lineHeight: 18, color: colors.muted },
  retry: { minHeight: touchTargets.minimum, marginRight: 36, justifyContent: "center" },
});
