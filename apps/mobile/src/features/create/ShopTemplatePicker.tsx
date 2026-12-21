import { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import type { CreateTemplate } from "./CreatePanels.tsx";
import type { useShopTemplates } from "./useShopTemplates.ts";

const ALL_CATEGORY = "全部";

export function ShopTemplatePicker({ catalog, selectedId, onSelect, onClose, onLogin }: {
  catalog: ReturnType<typeof useShopTemplates>; selectedId: string; onSelect: (item: CreateTemplate) => void; onClose: () => void; onLogin?: () => void;
}) {
  const [categoryFilter, setCategoryFilter] = useState(ALL_CATEGORY);
  const categories = useMemo(() => {
    const names = [...new Set(catalog.items.map(item => item.productType.trim()).filter(Boolean))];
    return names.length >= 2 ? [ALL_CATEGORY, ...names] : [];
  }, [catalog.items]);
  const activeCategory = categories.includes(categoryFilter) ? categoryFilter : ALL_CATEGORY;
  const visibleItems = useMemo(
    () => activeCategory === ALL_CATEGORY ? catalog.items : catalog.items.filter(item => item.productType.trim() === activeCategory),
    [activeCategory, catalog.items],
  );

  return <View style={styles.screen} accessibilityViewIsModal>
    <View style={styles.header}><View style={styles.search}><OutlineIcon name="search" size={18} color={colors.muted} />
      <TextInput accessibilityLabel={copy.search} placeholder={copy.search} placeholderTextColor={colors.muted} value={catalog.query} onChangeText={catalog.setQuery}
        returnKeyType="search" maxLength={100} autoCorrect={false} style={styles.input} />
      {catalog.query ? <Pressable accessibilityRole="button" accessibilityLabel={copy.clear} onPress={() => catalog.setQuery("")} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><OutlineIcon name="close" size={16} /></Pressable> : null}
    </View><Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><OutlineIcon name="close" size={20} /></Pressable></View>
    <View accessibilityRole="tablist" style={styles.tabs}>{(["recommended", "following", "saved"] as const).map(mode => <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: catalog.mode === mode }}
      onPress={() => { setCategoryFilter(ALL_CATEGORY); catalog.setMode(mode); }} style={({ pressed }) => [styles.tab, catalog.mode === mode && styles.activeTab, pressed && styles.pressed]}><Text style={[styles.tabText, catalog.mode === mode && styles.activeText]}>{copy.tabs[mode]}</Text></Pressable>)}</View>
    {categories.length > 0 ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryRow} style={styles.categoryScroll}>
        {categories.map(name => {
          const selected = activeCategory === name;
          return (
            <Pressable key={name} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => setCategoryFilter(name)}
              style={({ pressed }) => [styles.categoryPill, selected && styles.categoryPillActive, pressed && styles.pressed]}>
              <Text style={[styles.categoryPillText, selected && styles.categoryPillTextActive]}>{name}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    ) : null}
    <FlatList data={visibleItems} numColumns={2} keyExtractor={item => item.id} initialNumToRender={6} maxToRenderPerBatch={6} windowSize={4} keyboardShouldPersistTaps="handled"
      columnWrapperStyle={styles.gridRow}
      contentContainerStyle={styles.list} renderItem={({ item }) => {
        const isSelected = selectedId === item.id;
        const tag = item.customTag?.trim() || item.productType.trim();
        return <Pressable accessibilityRole="button" accessibilityLabel={`${item.title}，${item.source}`} accessibilityState={{ selected: isSelected }}
          onPress={() => onSelect(item)} style={({ pressed }) => [styles.card, isSelected && styles.selected, pressed && styles.pressed]}>
          <View style={styles.imageWrap}>
            {item.image && typeof item.image === "object" && "uri" in item.image && item.image.uri
              ? <RemoteImage uri={item.image.uri} label={item.title} usage="thumbnail" resizeMode="cover" style={styles.image} />
              : <View style={styles.imagePlaceholder}><OutlineIcon name="package" size={24} color={colors.muted} /></View>}
            {isSelected ? <View style={styles.selectedBadge}><AppIcon name="check" size={12} color={colors.inverse} /></View> : null}
          </View>
          <View style={styles.copy}>
            <Text numberOfLines={1} style={styles.label}>{item.title}</Text>
            <View style={styles.priceRow}>
              {item.priceText ? <Text numberOfLines={1} style={styles.price}>{item.priceText}</Text> : <Text numberOfLines={1} style={styles.meta}>{item.source}</Text>}
              {tag ? <Text numberOfLines={1} style={styles.tag}>{tag}</Text> : null}
            </View>
            {item.priceText && item.source ? <Text numberOfLines={1} style={styles.storeMeta}>{item.source}</Text> : null}
          </View>
        </Pressable>;
      }}
      ListEmptyComponent={catalog.requiresLogin ? <Pressable accessibilityRole="button" onPress={() => { onClose(); onLogin?.(); }} style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}><Text style={styles.meta}>{copy.loginTab}</Text></Pressable>
        : <View style={styles.emptyWrap}><Text style={styles.meta}>{catalog.loading ? copy.loading : catalog.error ?? (catalog.query ? copy.noResults : copy.emptyTabs[catalog.mode])}</Text></View>}
      ListFooterComponent={<View>{catalog.loading && visibleItems.length > 0 ? <ActivityIndicator color={colors.ink} style={styles.footerSpinner} /> : catalog.error ? <Pressable accessibilityRole="button" onPress={catalog.retry} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.meta}>{copy.error} · {copy.retry}</Text></Pressable>
        : catalog.nextCursor ? <Pressable accessibilityRole="button" onPress={() => void catalog.more()} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.activeText}>{copy.more}</Text></Pressable> : null}</View>} />
    {catalog.mode === "recommended" && !catalog.query && catalog.items.length > 1 ? <Pressable accessibilityRole="button" onPress={catalog.shuffle} style={({ pressed }) => [styles.shuffleAction, pressed && styles.pressed]}><Text style={styles.activeText}>{copy.shuffle}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  screen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  search: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  input: { flex: 1, minWidth: 0, paddingVertical: 0, ...typography.small, color: colors.ink },
  tabs: { flexDirection: "row", gap: spacing.lg, marginTop: spacing.xs, marginBottom: spacing.xs },
  tab: { minHeight: 38, justifyContent: "center", paddingHorizontal: 2, borderBottomWidth: 2, borderBottomColor: "transparent" },
  activeTab: { borderBottomColor: colors.ink },
  tabText: { ...typography.small, color: colors.muted, fontWeight: "600" },
  activeText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  categoryScroll: { flexGrow: 0, marginBottom: spacing.sm },
  categoryRow: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  categoryPill: { height: 30, paddingHorizontal: 13, borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: "center", alignItems: "center" },
  categoryPillActive: { backgroundColor: colors.ink },
  categoryPillText: { ...typography.caption, color: colors.secondaryInk, fontWeight: "600" },
  categoryPillTextActive: { color: colors.inverse },
  list: { gap: spacing.sm, paddingTop: 2, paddingBottom: spacing.lg },
  gridRow: { gap: spacing.sm },
  card: { flex: 1, maxWidth: "49%", padding: 8, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1.5, borderColor: "transparent" },
  selected: { borderColor: colors.ink },
  imageWrap: { width: "100%", aspectRatio: 1, borderRadius: radii.md, backgroundColor: colors.softFill, overflow: "hidden", position: "relative" },
  image: { width: "100%", height: "100%" },
  imagePlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  selectedBadge: { position: "absolute", top: 8, right: 8, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  copy: { paddingTop: 8, paddingHorizontal: 2, gap: 3 },
  label: { ...typography.small, color: colors.ink, fontWeight: "700" },
  priceRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  price: { ...typography.small, color: colors.ink, fontWeight: "800" },
  tag: { ...typography.caption, color: colors.muted, flexShrink: 1 },
  meta: { ...typography.small, color: colors.muted },
  storeMeta: { ...typography.caption, color: colors.muted },
  emptyWrap: { paddingVertical: spacing.xl, alignItems: "center" },
  emptyAction: { minHeight: touchTargets.minimum, paddingVertical: spacing.lg, alignItems: "center", justifyContent: "center" },
  footerSpinner: { marginVertical: spacing.sm },
  action: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  shuffleAction: { minHeight: 40, alignItems: "center", justifyContent: "center" },
});
