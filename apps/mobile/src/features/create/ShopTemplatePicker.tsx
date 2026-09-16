import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import type { CreateTemplate } from "./CreatePanels.tsx";
import type { useShopTemplates } from "./useShopTemplates.ts";

export function ShopTemplatePicker({ catalog, selectedId, onSelect, onClose }: {
  catalog: ReturnType<typeof useShopTemplates>; selectedId: string; onSelect: (item: CreateTemplate) => void; onClose: () => void;
}) {
  return <View style={styles.screen} accessibilityViewIsModal>
    <View style={styles.header}><View style={styles.copy}><Text accessibilityRole="header" style={styles.title}>{copy.title}</Text><Text style={styles.meta}>{copy.subtitle} · {copy.recommendation}</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={styles.action}><Text style={styles.label}>✕</Text></Pressable></View>
    <FlatList data={catalog.items} keyExtractor={item => item.id} initialNumToRender={5} maxToRenderPerBatch={5} windowSize={3}
      contentContainerStyle={styles.list} renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`${item.title}，${item.source}`} accessibilityState={{ selected: selectedId === item.id }}
        onPress={() => onSelect(item)} style={[styles.card, selectedId === item.id && styles.selected]}>
        {item.image && typeof item.image === "object" && "uri" in item.image && item.image.uri ? <RemoteImage uri={item.image.uri} label={item.title} usage="thumbnail" style={styles.image} /> : null}
        <View style={styles.copy}><Text style={styles.label}>{item.title}</Text><Text style={styles.meta}>{item.source}</Text><Text style={styles.select}>{selectedId === item.id ? copy.selected : copy.select}</Text></View>
      </Pressable>}
      ListEmptyComponent={<Text style={styles.meta}>{catalog.loading ? copy.loading : catalog.error ?? copy.empty}</Text>}
      ListFooterComponent={<View>{catalog.loading ? <ActivityIndicator color={colors.teal} /> : catalog.error ? <Pressable accessibilityRole="button" onPress={catalog.retry} style={styles.action}><Text style={styles.meta}>{copy.error} · {copy.retry}</Text></Pressable>
        : catalog.nextCursor ? <Pressable accessibilityRole="button" onPress={() => void catalog.more()} style={styles.action}><Text style={styles.select}>{copy.more}</Text></Pressable> : null}</View>} />
    {catalog.items.length > 1 ? <Pressable accessibilityRole="button" onPress={catalog.shuffle} style={styles.action}><Text style={styles.select}>{copy.shuffle}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas, padding: spacing.md }, header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.md },
  title: { ...typography.title, color: colors.ink }, label: { ...typography.body, color: colors.ink, fontWeight: "700" }, meta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  copy: { flex: 1, minWidth: 0 }, list: { gap: spacing.sm, paddingBottom: spacing.lg },
  card: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  selected: { borderColor: colors.teal }, image: { width: 88, height: 100, borderRadius: radii.md, backgroundColor: colors.softFill },
  select: { ...typography.small, color: colors.teal, fontWeight: "700", marginTop: spacing.xs }, action: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
});
