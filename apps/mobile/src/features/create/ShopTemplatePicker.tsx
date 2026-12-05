import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import type { CreateTemplate } from "./CreatePanels.tsx";
import type { useShopTemplates } from "./useShopTemplates.ts";

export function ShopTemplatePicker({ catalog, selectedId, onSelect, onClose, onLogin }: {
  catalog: ReturnType<typeof useShopTemplates>; selectedId: string; onSelect: (item: CreateTemplate) => void; onClose: () => void; onLogin?: () => void;
}) {
  return <View style={styles.screen} accessibilityViewIsModal>
    <View style={styles.header}><View style={styles.search}><OutlineIcon name="search" size={18} color={colors.muted} />
      <TextInput accessibilityLabel={copy.search} placeholder={copy.search} placeholderTextColor={colors.muted} value={catalog.query} onChangeText={catalog.setQuery}
        returnKeyType="search" maxLength={100} autoCorrect={false} style={styles.input} />
      {catalog.query ? <Pressable accessibilityRole="button" accessibilityLabel={copy.clear} onPress={() => catalog.setQuery("")} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><OutlineIcon name="close" size={16} /></Pressable> : null}
    </View><Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><OutlineIcon name="close" size={20} /></Pressable></View>
    <View accessibilityRole="tablist" style={styles.tabs}>{(["recommended", "following", "saved"] as const).map(mode => <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: catalog.mode === mode }}
      onPress={() => catalog.setMode(mode)} style={({ pressed }) => [styles.tab, catalog.mode === mode && styles.activeTab, pressed && styles.pressed]}><Text style={[styles.meta, catalog.mode === mode && styles.activeText]}>{copy.tabs[mode]}</Text></Pressable>)}</View>
    <FlatList data={catalog.items} keyExtractor={item => item.id} initialNumToRender={5} maxToRenderPerBatch={5} windowSize={3} keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.list} renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`${item.title}，${item.source}`} accessibilityState={{ selected: selectedId === item.id }}
        onPress={() => onSelect(item)} style={({ pressed }) => [styles.card, selectedId === item.id && styles.selected, pressed && styles.pressed]}>
        {item.image && typeof item.image === "object" && "uri" in item.image && item.image.uri ? <RemoteImage uri={item.image.uri} label={item.title} usage="thumbnail" style={styles.image} /> : null}
        <View style={styles.copy}><Text numberOfLines={2} style={styles.label}>{item.title}</Text><Text numberOfLines={1} style={styles.meta}>{item.source}</Text><Text numberOfLines={1} style={styles.category}>{item.productType}</Text></View>
        <AppIcon name={selectedId === item.id ? "check" : "chevron-right"} size={18} color={selectedId === item.id ? colors.ink : colors.muted} />
      </Pressable>}
      ListEmptyComponent={catalog.requiresLogin ? <Pressable accessibilityRole="button" onPress={() => { onClose(); onLogin?.(); }} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.meta}>{copy.loginTab}</Text></Pressable>
        : <Text style={styles.meta}>{catalog.loading ? copy.loading : catalog.error ?? (catalog.query ? copy.noResults : copy.emptyTabs[catalog.mode])}</Text>}
      ListFooterComponent={<View>{catalog.loading ? <ActivityIndicator color={colors.teal} /> : catalog.error ? <Pressable accessibilityRole="button" onPress={catalog.retry} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.meta}>{copy.error} · {copy.retry}</Text></Pressable>
        : catalog.nextCursor ? <Pressable accessibilityRole="button" onPress={() => void catalog.more()} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.activeText}>{copy.more}</Text></Pressable> : null}</View>} />
    {catalog.mode === "recommended" && !catalog.query && catalog.items.length > 1 ? <Pressable accessibilityRole="button" onPress={catalog.shuffle} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.activeText}>{copy.shuffle}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  pressed: { opacity: 0.65 },
  screen: { flex: 1, backgroundColor: colors.canvas, padding: spacing.md }, header: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  search: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  input: { flex: 1, minWidth: 0, paddingVertical: 0, ...typography.small, color: colors.ink },
  tabs: { flexDirection: "row", gap: spacing.lg, marginVertical: spacing.sm }, tab: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.sm, borderBottomWidth: 2, borderBottomColor: "transparent" },
  activeTab: { borderBottomColor: colors.ink }, activeText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  label: { ...typography.body, color: colors.ink, fontWeight: "700" }, meta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs }, category: { ...typography.utility, color: colors.muted, marginTop: spacing.sm },
  copy: { flex: 1, minWidth: 0 }, list: { gap: spacing.sm, paddingBottom: spacing.lg },
  card: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  // Black selection, as everywhere else in the APP (2026-10-27 D6).
  selected: { borderColor: colors.ink }, image: { width: 88, height: 100, borderRadius: radii.md, backgroundColor: colors.softFill },
  action: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
});
