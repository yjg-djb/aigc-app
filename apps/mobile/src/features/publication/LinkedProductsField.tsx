import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { formatMoney } from "../../shared/commerce/money.ts";
import type { LinkableProduct } from "../../shared/content/linkableProducts.ts";
import { MAX_LINKED_PRODUCTS } from "../../shared/content/ownedContentRepository.ts";
import { linkedProductsCopy as copy } from "../../shared/messages/linkedProducts.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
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
    <View accessibilityRole="tablist" style={styles.tabs}>
      {(["bought", "favorites", "search"] as const).map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: tab === value }} onPress={() => setTab(value)}
        style={[styles.tab, tab === value && styles.tabSelected]}><Text style={[styles.tabText, tab === value && styles.tabTextSelected]}>{copy.tabs[value]}</Text></Pressable>)}
    </View>
    {tab === "search" ? <TextInput accessibilityLabel={copy.searchPlaceholder} autoCapitalize="none" maxLength={200} onChangeText={setQuery} placeholder={copy.searchPlaceholder}
      placeholderTextColor={colors.quiet} returnKeyType="search" style={styles.search} value={query} /> : null}
    <Text style={styles.meta}>{copy.chosen(chosen.length, MAX_LINKED_PRODUCTS)} · {copy.onlyPlatform}</Text>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
      {view.status === "loading" ? <ActivityIndicator accessibilityLabel={copy.loading} color={colors.ink} style={styles.state} /> : null}
      {view.status === "error" ? <Pressable accessibilityRole="button" onPress={retry} style={styles.state}><Text style={styles.meta}>{copy.failed}</Text></Pressable> : null}
      {view.status === "idle" && tab === "search" ? <Text style={[styles.meta, styles.state]}>{copy.searchHint}</Text> : null}
      {view.status === "ready" && !view.items.length ? <Text style={[styles.meta, styles.state]}>{copy.empty[tab]}</Text> : null}
      {view.status === "ready" ? view.items.map(item => {
        const selected = chosen.some(other => other.id === item.id), blocked = !selected && full;
        return <Pressable key={item.id} accessibilityLabel={`${item.name}，${formatMoney(item.price, item.currency)}`} accessibilityRole="checkbox" accessibilityState={{ checked: selected, disabled: blocked }}
          disabled={blocked} onPress={() => toggle(item)} style={({ pressed }) => [styles.row, blocked && styles.blocked, pressed && styles.pressed]}>
          <Thumb uri={item.coverUrl} />
          <View style={styles.copy}><Text numberOfLines={1} style={styles.name}>{item.name}</Text><Text style={styles.meta}>{formatMoney(item.price, item.currency)}</Text></View>
          <View style={[styles.check, selected && styles.checkSelected]}>{selected ? <Text style={styles.checkText}>✓</Text> : null}</View>
        </Pressable>;
      }) : null}
    </ScrollView>
    <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.done, pressed && styles.pressed]}><Text style={styles.doneText}>{copy.done}</Text></Pressable>
  </ConsumerSheet>;
}

function Thumb({ uri }: { readonly uri: string | null }) {
  return uri ? <Image accessibilityIgnoresInvertColors source={{ uri }} style={styles.thumb} /> : <View style={[styles.thumb, styles.thumbEmpty]} />;
}

const styles = StyleSheet.create({
  field: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  header: { minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  label: { ...typography.label, color: colors.ink }, hint: { ...typography.small, color: colors.muted },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xxs },
  copy: { flex: 1, minWidth: 0 }, name: { ...typography.label, color: colors.ink }, meta: { ...typography.small, color: colors.muted },
  thumb: { width: 44, height: 44, borderRadius: radii.sm, backgroundColor: colors.softFill }, thumbEmpty: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  icon: { width: 32, height: 32, alignItems: "center", justifyContent: "center" }, iconText: { ...typography.heading, color: colors.muted },
  tabs: { flexDirection: "row", gap: spacing.xs, marginBottom: spacing.sm },
  tab: { minHeight: 36, paddingHorizontal: spacing.sm, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, justifyContent: "center" },
  tabSelected: { backgroundColor: colors.ink, borderColor: colors.ink }, tabText: { ...typography.small, color: colors.ink }, tabTextSelected: { color: colors.inverse },
  search: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.raisedSurface, paddingHorizontal: spacing.sm, marginBottom: spacing.sm, ...typography.body, color: colors.ink },
  list: { maxHeight: 420, marginTop: spacing.xs }, state: { paddingVertical: spacing.lg, textAlign: "center", alignSelf: "center" },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  checkSelected: { backgroundColor: colors.ink, borderColor: colors.ink }, checkText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  blocked: { opacity: 0.4 }, pressed: { opacity: 0.7 },
  done: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  doneText: { ...typography.label, color: colors.inverse },
});
