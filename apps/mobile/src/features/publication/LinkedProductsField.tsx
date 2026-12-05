import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { formatMoney } from "../../shared/commerce/money.ts";
import type { LinkableProduct } from "../../shared/content/linkableProducts.ts";
import { MAX_LINKED_PRODUCTS } from "../../shared/content/ownedContentRepository.ts";
import { linkedProductsCopy as copy } from "../../shared/messages/linkedProducts.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { useLinkableProducts, type LinkableTab } from "./useLinkableProducts.ts";

export type LinkedProduct = LinkableProduct & { readonly source: LinkableTab | "existing" };

/** 关联商品 on the publish form: at most six on-sale platform products, in order; never an outside link. */
export function LinkedProductsField({ value, disabled, onChange }: {
  readonly value: readonly LinkedProduct[]; readonly disabled: boolean; readonly onChange: (next: readonly LinkedProduct[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const move = (index: number) => { const next = [...value]; [next[index - 1], next[index]] = [next[index]!, next[index - 1]!]; onChange(next); };
  return <View style={styles.field}>
    <Pressable accessibilityHint={copy.addHint} accessibilityRole="button" disabled={disabled || value.length >= MAX_LINKED_PRODUCTS} onPress={() => setOpen(true)}
      style={({ pressed }) => [styles.header, pressed && styles.pressed]}>
      <Text style={styles.label}>{copy.title(value.length, MAX_LINKED_PRODUCTS)}</Text>
      <Text style={styles.hint}>{value.length >= MAX_LINKED_PRODUCTS ? copy.full : copy.add}</Text>
    </Pressable>
    {value.map((item, index) => <View key={item.id} style={styles.row}>
      <Thumb uri={item.coverUrl} />
      <View style={styles.copy}><Text numberOfLines={1} style={styles.name}>{item.name}</Text>
        <Text style={styles.meta}>{formatMoney(item.price, item.currency)}{item.source !== "existing" && item.source !== "search" ? ` · ${copy.tabs[item.source]}` : ""}</Text></View>
      {index > 0 ? <Pressable accessibilityLabel={copy.moveUp(item.name)} accessibilityRole="button" disabled={disabled} hitSlop={touchTargets.compactIconHitSlop} onPress={() => move(index)} style={styles.icon}><Text style={styles.iconText}>↑</Text></Pressable> : null}
      <Pressable accessibilityLabel={copy.remove(item.name)} accessibilityRole="button" disabled={disabled} hitSlop={touchTargets.compactIconHitSlop} onPress={() => onChange(value.filter(other => other.id !== item.id))} style={styles.icon}><Text style={styles.iconText}>×</Text></Pressable>
    </View>)}
    <LinkablePicker visible={open} chosen={value} onClose={() => setOpen(false)} onChange={onChange} />
  </View>;
}

function LinkablePicker({ visible, chosen, onClose, onChange }: {
  readonly visible: boolean; readonly chosen: readonly LinkedProduct[]; readonly onClose: () => void; readonly onChange: (next: readonly LinkedProduct[]) => void;
}) {
  const [tab, setTab] = useState<LinkableTab>("bought");
  const [query, setQuery] = useState("");
  const { view, retry } = useLinkableProducts(visible, tab, query);
  const full = chosen.length >= MAX_LINKED_PRODUCTS;
  const toggle = (item: LinkableProduct) => onChange(chosen.some(other => other.id === item.id) ? chosen.filter(other => other.id !== item.id)
    : full ? chosen : [...chosen, { ...item, source: tab }]);
  return <ConsumerSheet title={copy.pickerTitle} expanded visible={visible} onClose={onClose}>
    <View style={styles.pickerBody}>
      <View style={styles.pickerTop}>
        <View accessibilityRole="tablist" style={styles.tabs}>
          {(["bought", "favorites", "search"] as const).map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: tab === value }} onPress={() => setTab(value)}
            style={[styles.tab, tab === value && styles.tabSelected]}><Text style={[styles.tabText, tab === value && styles.tabTextSelected]}>{copy.tabs[value]}</Text></Pressable>)}
        </View>
        {tab === "search" ? <View style={styles.searchWrap}>
          <OutlineIcon name="search" size={18} color={colors.muted} />
          <TextInput accessibilityLabel={copy.searchPlaceholder} autoCapitalize="none" maxLength={200} onChangeText={setQuery} placeholder={copy.searchPlaceholder}
            placeholderTextColor={colors.quiet} returnKeyType="search" style={styles.searchInput} value={query} />
        </View> : null}
        <View style={styles.metaBar}>
          <Text style={styles.meta}>{copy.chosen(chosen.length, MAX_LINKED_PRODUCTS)}</Text>
        </View>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.list} contentContainerStyle={styles.listContent}>
        {view.status === "loading" ? <View style={styles.emptyBox}><ActivityIndicator accessibilityLabel={copy.loading} color={colors.ink} /></View> : null}
        {view.status === "error" ? <View style={styles.emptyBox}><Pressable accessibilityRole="button" onPress={retry} style={styles.emptyAction}><Text style={styles.emptyActionText}>{copy.failed}</Text></Pressable></View> : null}
        {view.status === "idle" && tab === "search" ? <View style={styles.emptyBox}><Text style={styles.emptyTitle}>{copy.searchHint}</Text></View> : null}
        {view.status === "ready" && !view.items.length ? <View style={styles.emptyBox}>
          <View style={styles.emptyIcon}><OutlineIcon name="package" size={22} color={colors.muted} /></View>
          <Text style={styles.emptyTitle}>{copy.empty[tab]}</Text>
          {tab !== "search" ? <Pressable accessibilityRole="button" onPress={() => setTab("search")} style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}>
            <Text style={styles.emptyActionText}>去搜索商品 ›</Text>
          </Pressable> : null}
        </View> : null}
        {view.status === "ready" ? view.items.map(item => {
          const selected = chosen.some(other => other.id === item.id), blocked = !selected && full;
          return <Pressable key={item.id} accessibilityLabel={`${item.name}，${formatMoney(item.price, item.currency)}`} accessibilityRole="checkbox" accessibilityState={{ checked: selected, disabled: blocked }}
            disabled={blocked} onPress={() => toggle(item)} style={({ pressed }) => [styles.pickerRow, selected && styles.pickerRowSelected, blocked && styles.blocked, pressed && styles.pressed]}>
            <Thumb uri={item.coverUrl} />
            <View style={styles.copy}><Text numberOfLines={1} style={styles.name}>{item.name}</Text><Text style={styles.meta}>{formatMoney(item.price, item.currency)}</Text></View>
            <View style={[styles.check, selected && styles.checkSelected]}>{selected ? <Text style={styles.checkText}>✓</Text> : null}</View>
          </Pressable>;
        }) : null}
      </ScrollView>
      <View style={styles.pickerFooter}>
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.done, pressed && styles.pressed]}>
          <Text style={styles.doneText}>{chosen.length ? `${copy.done}（已选 ${chosen.length} 件）` : copy.done}</Text>
        </Pressable>
      </View>
    </View>
  </ConsumerSheet>;
}

function Thumb({ uri }: { readonly uri: string | null }) {
  return uri ? <Image accessibilityIgnoresInvertColors source={{ uri }} style={styles.thumb} /> : <View style={[styles.thumb, styles.thumbEmpty]} />;
}

const styles = StyleSheet.create({
  field: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  header: { minHeight: 54, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  label: { ...typography.label, color: colors.ink }, hint: { ...typography.small, color: colors.muted },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xxs },
  copy: { flex: 1, minWidth: 0 }, name: { ...typography.label, color: colors.ink }, meta: { ...typography.small, color: colors.muted },
  thumb: { width: 46, height: 46, borderRadius: radii.xs + 2, backgroundColor: colors.softFill }, thumbEmpty: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  icon: { width: 32, height: 32, alignItems: "center", justifyContent: "center" }, iconText: { ...typography.heading, color: colors.muted },
  pickerBody: { flex: 1, minHeight: 0 },
  pickerTop: { paddingHorizontal: spacing.md },
  tabs: { flexDirection: "row", backgroundColor: colors.canvas, borderRadius: radii.sm, padding: 3 },
  tab: { flex: 1, minHeight: 38, borderRadius: radii.sm - 3, alignItems: "center", justifyContent: "center" },
  tabSelected: { backgroundColor: colors.surface }, tabText: { ...typography.small, fontWeight: "600", color: colors.muted }, tabTextSelected: { color: colors.ink, fontWeight: "700" },
  searchWrap: { flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: spacing.sm },
  searchInput: { flex: 1, minWidth: 0, ...typography.body, color: colors.ink, paddingVertical: spacing.xs },
  metaBar: { paddingTop: spacing.sm, paddingBottom: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  list: { flex: 1, minHeight: 0 },
  listContent: { flexGrow: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs },
  emptyBox: { flex: 1, minHeight: 220, alignItems: "center", justifyContent: "center", gap: spacing.sm, paddingHorizontal: spacing.lg },
  emptyIcon: { width: 48, height: 48, borderRadius: radii.md, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center" },
  emptyTitle: { ...typography.small, color: colors.muted, textAlign: "center" },
  emptyAction: { minHeight: 38, paddingHorizontal: spacing.md, borderRadius: radii.xs + 2, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  emptyActionText: { ...typography.label, color: colors.ink },
  pickerRow: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface },
  pickerRowSelected: { backgroundColor: colors.raisedSurface, borderColor: colors.strongLine },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  checkSelected: { backgroundColor: colors.ink, borderColor: colors.ink }, checkText: { ...typography.caption, fontWeight: "800", color: colors.inverse },
  blocked: { opacity: 0.4 }, pressed: { opacity: 0.7 },
  pickerFooter: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface },
  done: { minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  doneText: { ...typography.label, color: colors.inverse },
});
