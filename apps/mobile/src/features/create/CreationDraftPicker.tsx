import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { DesignerDraftItem } from "../../shared/ai/designerWorkspaceClient.ts";
import { creationDraftCopy as copy } from "../../shared/messages/creationDrafts.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { draftTime } from "./draftTime.ts";
import type { CreationWorkspaceRegistry } from "./creationWorkspaceRegistry.ts";

function isBlankDraft(item: DesignerDraftItem): boolean {
  const summary = item.summary.trim();
  return !summary || summary === copy.unnamed;
}

export function CreationDraftPicker({ registry, onSelect, onClose }: { registry: CreationWorkspaceRegistry; onSelect: (item: DesignerDraftItem) => void; onClose: () => void }) {
  const [revision, setRevision] = useState(0);
  const [cursor, setCursor] = useState<string>();
  const [filter, setFilter] = useState<"all" | "active">("all");
  const [state, setState] = useState({ items: registry.localDrafts(), nextCursor: null as string | null, loading: true, error: false });
  useEffect(() => {
    let owned = true;
    void registry.retryPending().then(() => registry.storage.drafts(cursor)).then(page => {
      if (!owned) return;
      setState(prior => {
        const all = new Map((cursor ? prior.items : []).map(item => [item.sessionId, item]));
        for (const item of [...page.items, ...registry.localDrafts()]) all.set(item.sessionId, item);
        return { items: [...all.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), nextCursor: page.nextCursor, loading: false, error: false };
      });
    }).catch(() => { if (owned) setState(prior => ({ ...prior, items: cursor ? prior.items : registry.localDrafts(), loading: false, error: true })); });
    return () => { owned = false; };
  }, [registry, cursor, revision]);

  const activeItems = useMemo(() => state.items.filter(item => !isBlankDraft(item)), [state.items]);
  const hasBlank = activeItems.length < state.items.length;
  const visibleItems = filter === "active" ? activeItems : state.items;

  return <View style={styles.screen} accessibilityViewIsModal>
    <View style={styles.header}>
      <View style={styles.headerCopy}>
        <Text accessibilityRole="header" style={styles.title}>{copy.open}</Text>
        {state.items.length > 0 ? <Text style={styles.subtitle}>{copy.count(state.items.length)}</Text> : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.close} onPress={onClose} style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}>
        <OutlineIcon name="close" size={20} />
      </Pressable>
    </View>

    {state.items.length > 0 && hasBlank ? (
      <View accessibilityRole="tablist" style={styles.filterBar}>
        <Pressable accessibilityRole="tab" accessibilityState={{ selected: filter === "all" }} onPress={() => setFilter("all")}
          style={[styles.filterPill, filter === "all" && styles.filterPillActive]}>
          <Text style={[styles.filterText, filter === "all" && styles.filterTextActive]}>{copy.filterAll} ({state.items.length})</Text>
        </Pressable>
        <Pressable accessibilityRole="tab" accessibilityState={{ selected: filter === "active" }} onPress={() => setFilter("active")}
          style={[styles.filterPill, filter === "active" && styles.filterPillActive]}>
          <Text style={[styles.filterText, filter === "active" && styles.filterTextActive]}>{copy.filterActive} ({activeItems.length})</Text>
        </Pressable>
      </View>
    ) : null}

    <FlatList data={visibleItems} keyExtractor={item => item.sessionId} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}
      renderItem={({ item }) => {
        const blank = isBlankDraft(item);
        const unsynced = Boolean(registry.error(item.sessionId));
        const time = draftTime(item.updatedAt);
        const footerMeta = [item.storeName, time].filter(Boolean).join(" · ");
        return <Pressable accessibilityRole="button" accessibilityLabel={`${item.template.title}，${item.summary}`} onPress={() => onSelect(item)}
          style={({ pressed }) => [styles.card, blank && styles.cardBlank, pressed && styles.pressed]}>
          {item.coverUrl ? (
            <RemoteImage uri={item.coverUrl} label={`${item.template.title}商品图`} usage="thumbnail" resizeMode="cover" style={styles.thumb} />
          ) : (
            <View style={styles.thumbPlaceholder}><OutlineIcon name="draft" size={22} color={colors.muted} /></View>
          )}
          <View style={styles.body}>
            <View style={styles.topRow}>
              <Text numberOfLines={1} style={styles.label}>{item.template.title}</Text>
              <View style={[styles.statusBadge, unsynced ? styles.badgeWarn : blank ? styles.badgeMuted : styles.badgeTeal]}>
                <Text style={[styles.statusBadgeText, unsynced ? styles.badgeWarnText : blank ? styles.badgeMutedText : styles.badgeTealText]}>
                  {unsynced ? copy.local : blank ? copy.statusBlank : copy.statusActive}
                </Text>
              </View>
            </View>
            <Text numberOfLines={2} style={[styles.summary, blank && styles.summaryBlank]}>{item.summary || copy.unnamed}</Text>
            <Text numberOfLines={1} style={styles.meta}>{footerMeta || time}{unsynced ? ` · ${copy.local}` : ""}</Text>
          </View>
          <View style={styles.chevron}><AppIcon name="chevron-right" size={16} color={colors.signal} /></View>
        </Pressable>;
      }}
      ListEmptyComponent={
        state.loading ? <View style={styles.emptyState}><ActivityIndicator color={colors.ink} /><Text style={styles.emptyMeta}>{copy.loading}</Text></View>
          : !state.error ? <View style={styles.emptyState}>
            <View style={styles.emptyIcon}><OutlineIcon name="draft" size={26} color={colors.muted} /></View>
            <Text style={styles.emptyTitle}>{filter === "active" && state.items.length > 0 ? copy.emptyActive : copy.empty}</Text>
          </View> : null
      }
      ListFooterComponent={<View style={styles.footer}>
        {state.loading && state.items.length > 0 ? <ActivityIndicator color={colors.teal} /> : null}
        {state.error ? (
          <Pressable accessibilityRole="button" onPress={() => { setState(prior => ({ ...prior, loading: true, error: false })); setRevision(value => value + 1); }}
            style={({ pressed }) => [styles.footerButton, pressed && styles.pressed]}>
            <Text style={styles.footerButtonText}>{copy.error} · {copy.retry}</Text>
          </Pressable>
        ) : state.nextCursor ? (
          <Pressable accessibilityRole="button" onPress={() => { setState(prior => ({ ...prior, loading: true, error: false })); setCursor(state.nextCursor!); }}
            style={({ pressed }) => [styles.footerButton, pressed && styles.pressed]}>
            <Text style={styles.footerButtonText}>{copy.more}</Text>
          </Pressable>
        ) : null}
      </View>} />
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.sm },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.caption, color: colors.muted, marginTop: 2 },
  closeBtn: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  filterBar: { flexDirection: "row", gap: spacing.xs, marginBottom: spacing.sm },
  filterPill: { minHeight: 34, paddingHorizontal: 14, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  filterPillActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  filterText: { ...typography.small, fontWeight: "700", color: colors.muted },
  filterTextActive: { color: colors.inverse },
  list: { gap: spacing.sm, paddingBottom: spacing.xl },
  card: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm + 2, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  cardBlank: { backgroundColor: colors.raisedSurface },
  thumb: { width: 60, height: 60, borderRadius: radii.md, backgroundColor: colors.softFill },
  thumbPlaceholder: { width: 60, height: 60, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  body: { flex: 1, minWidth: 0, gap: 3 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  label: { ...typography.body, color: colors.ink, fontWeight: "700", flex: 1, minWidth: 0 },
  statusBadge: { borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 2, flexShrink: 0 },
  badgeTeal: { backgroundColor: colors.tealSoft },
  badgeMuted: { backgroundColor: colors.softFill },
  badgeWarn: { backgroundColor: colors.roseSoft },
  statusBadgeText: { fontSize: 11, lineHeight: 14, fontWeight: "700" },
  badgeTealText: { color: colors.teal },
  badgeMutedText: { color: colors.muted },
  badgeWarnText: { color: colors.rose },
  summary: { ...typography.small, color: colors.secondaryInk },
  summaryBlank: { color: colors.muted },
  meta: { ...typography.caption, color: colors.muted },
  chevron: { paddingLeft: 2 },
  emptyState: { alignItems: "center", justifyContent: "center", paddingVertical: spacing.xxl, gap: spacing.sm },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  emptyTitle: { ...typography.body, color: colors.muted, fontWeight: "600" },
  emptyMeta: { ...typography.small, color: colors.muted },
  footer: { paddingVertical: spacing.sm, alignItems: "center" },
  footerButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  footerButtonText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  pressed: { opacity: 0.68 },
});
